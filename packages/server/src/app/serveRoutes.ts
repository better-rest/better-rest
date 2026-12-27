import type {
	AbsolutePath,
	ResolvedRoute,
	RouteError,
} from "@better-rest/core";
import {
	joinPrefix,
	mountPrefix,
	type HttpMethod,
} from "@better-rest/core/contract";
import { isThenable, type MaybePromise } from "@better-rest/core/utils";
import type { HttpRequest } from "../builder/httpRequest.ts";
import {
	asRouteError,
	InternalServerError,
	RouteNotFound,
} from "../pipeline/errors.ts";
import { executeRoute } from "../pipeline/executeRoute.ts";
import {
	createInputReader,
	type InputReader,
	type RequestReader,
} from "../pipeline/requestHandler.ts";
import {
	encodeResult,
	toErrorResult,
	type Sent,
} from "../pipeline/response.ts";
import type { ReportError, SseOptions } from "../pipeline/sse.ts";
import {
	createRouteMatcher,
	flattenRouteImplementations,
	resolveImplementationPath,
	type RuntimeImplementation,
	type RuntimeImplementationTree,
} from "../routing/match.ts";
import {
	runAppMiddleware,
	toReply,
	type AppMiddleware,
} from "./appMiddleware.ts";

// Middleware that doesn't declare arguments accepts any, which would make the app
// accept any too.
export type DeclaredArgs<TArgs extends unknown[]> = unknown[] extends TArgs
	? []
	: TArgs;

/** What `onError` receives with an error. */
export type ErrorInfo = {
	/** The request as it was sent. */
	request: HttpRequest;
	/** The route's definition, or `undefined` when none matches. */
	route: ResolvedRoute | undefined;
};

/** The options of `createApp()` on every runtime. */
export type AppOptions<TArgs extends unknown[] = unknown[]> = {
	/**
	 * Runs around every request, in order with the first one outermost.
	 *
	 * @see {@link https://better-rest.dev/docs/server/app-middleware}
	 */
	middleware?: readonly AppMiddleware<TArgs>[];
	/**
	 * The path the routes are served under, such as `/api`. Clients take the same
	 * `mountPath`.
	 */
	mountPath?: AbsolutePath;
	/**
	 * Called with each error, such as for logging. Return a `RouteError` or a
	 * Fetch `Response` to send it instead. A `RouteError` it throws is sent too.
	 * Async work in it isn't awaited, so it can't change the response.
	 *
	 * @remarks It also receives the errors of unmatched requests, the `context`
	 * function, responses that fail validation, and event streams that fail after
	 * the response started. On Node, it also receives the errors of other streams.
	 * What it returns for a stream isn't sent.
	 *
	 * @see {@link https://better-rest.dev/docs/errors#report-errors}
	 */
	onError?: (
		error: unknown,
		info: ErrorInfo,
	) => RouteError | Response | void | Promise<void>;
	/**
	 * Skips request validation. The types stay as if the schemas ran.
	 *
	 * @remarks Coercions, transforms and defaults don't apply, so disable
	 * validation only with schemas that don't change values.
	 *
	 * @see {@link http-behavior/validation#disabling-validation}
	 */
	disableRequestValidation?: boolean;
	/**
	 * Skips response validation. The types stay as if the schemas ran.
	 *
	 * @remarks Coercions, transforms and defaults don't apply, so disable
	 * validation only with schemas that don't change values. Errors are still
	 * validated when they're created.
	 *
	 * @see {@link http-behavior/validation#disabling-validation}
	 */
	disableResponseValidation?: boolean;
	/** Options of event streams. */
	sse?: SseOptions;
};

// `TTarget` is what the response is written to, if the runtime has one.
export type Runtime<TRequest, TTarget, TOutput> = RequestReader<TRequest> & {
	// Throws only before the response starts.
	write: (
		result: Sent,
		target: TTarget,
		report: ReportError | undefined,
	) => MaybePromise<TOutput>;
};

type ServeOptions<TRequest> = AppOptions & {
	context?: object | ((request: TRequest, ...args: unknown[]) => unknown);
};

export type ServedRoute<TRequest> = {
	method: HttpMethod;
	path: string;
	implementation: RuntimeImplementation;
	readInput: InputReader<TRequest>;
};

export type RouteMatch<TRequest> = {
	route: ServedRoute<TRequest>;
	params: Record<string, string> | undefined;
};

// Calls `onError`, and returns what it returned to send instead.
type ErrorReport = (error: unknown) => RouteError | Response | void;

const replacementFor = (error: unknown, report: ErrorReport | undefined) => {
	try {
		return report?.(error);
	} catch (thrown) {
		return asRouteError(thrown);
	}
};

// Passes an error's response to `send`. An error that can't be sent, such as with
// a bigint in its data or a header the runtime rejects, is a server bug.
const sendError = <T>(
	error: unknown,
	report: ErrorReport | undefined,
	send: (sent: Sent) => T,
): T => {
	try {
		const replacement = replacementFor(error, report);
		return send(
			replacement instanceof Response
				? replacement
				: toErrorResult(replacement ?? error),
		);
	} catch (cause) {
		return send(toErrorResult(new InternalServerError({ cause })));
	}
};

export const serveRoutes = <TRequest, TTarget, TOutput>(
	router: RuntimeImplementationTree,
	{
		mountPath,
		context,
		middleware,
		onError,
		...options
	}: ServeOptions<TRequest>,
	runtime: Runtime<TRequest, TTarget, TOutput>,
) => {
	const prefix = mountPrefix(mountPath);
	const routes = flattenRouteImplementations(router).map(
		(implementation): ServedRoute<TRequest> => {
			const path = joinPrefix(
				prefix,
				resolveImplementationPath(implementation.route.path) as AbsolutePath,
			);
			return {
				method: implementation.route.method,
				path,
				implementation,
				readInput: createInputReader(implementation, options, runtime),
			};
		},
	);
	const matchRoute = createRouteMatcher(routes);

	const runMatch = (
		match: RouteMatch<TRequest> | undefined,
		request: TRequest,
		httpRequest: HttpRequest,
		args: unknown[],
	): MaybePromise<Sent> => {
		if (!match) throw new RouteNotFound();
		const { route, params } = match;
		const run = (value: object | undefined) => {
			const result = executeRoute(
				route.implementation,
				httpRequest,
				value,
				() => route.readInput(request, params),
				options,
			);
			return isThenable(result)
				? result.then(encodeResult)
				: encodeResult(result);
		};
		const value = (
			typeof context === "function" ? context(request, ...args) : context
		) as MaybePromise<object | undefined>;
		return isThenable(value) ? value.then(run) : run(value);
	};

	// Never throws or rejects. Runs synchronously when every step can.
	const serve = (
		request: TRequest,
		target: TTarget,
		args: unknown[],
		// Bun's router has already matched the route.
		match: RouteMatch<TRequest> | undefined = matchRoute(
			runtime.method(request),
			runtime.url(request),
		),
	): MaybePromise<TOutput> => {
		const httpRequest = runtime.toHttpRequest(request);
		const route = match?.route.implementation.route as
			| ResolvedRoute
			| undefined;
		const report =
			onError &&
			((error: unknown) => {
				const returned = onError(error, { request: httpRequest, route });
				// Nothing awaits it, so a rejection would end the Node process.
				if (isThenable(returned)) returned.then(undefined, () => {});
				else return returned;
			});
		const fail = (error: unknown) =>
			sendError(error, report, (sent) =>
				runtime.write(sent, target, undefined),
			);
		try {
			const result = middleware?.length
				? runAppMiddleware(
						middleware,
						{ request: httpRequest, route, args },
						options.sse,
						() => runMatch(match, request, httpRequest, args),
						(error) => sendError(error, report, toReply),
					)
				: runMatch(match, request, httpRequest, args);
			return isThenable(result)
				? result.then((sent) => runtime.write(sent, target, report)).catch(fail)
				: runtime.write(result, target, report);
		} catch (error) {
			return fail(error);
		}
	};

	return { routes, serve };
};
