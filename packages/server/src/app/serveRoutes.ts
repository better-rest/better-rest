import type { AbsolutePath, ResolvedRoute } from "@better-rest/core";
import {
	joinPrefix,
	mountPrefix,
	type HttpMethod,
} from "@better-rest/core/contract";
import { isThenable, type MaybePromise } from "@better-rest/core/utils";
import type { HttpRequest } from "../builder/httpRequest.ts";
import { RouteNotFound } from "../pipeline/errors.ts";
import { executeRoute, type RouteResult } from "../pipeline/executeRoute.ts";
import {
	createInputReader,
	type InputReader,
	type RequestReader,
} from "../pipeline/requestHandler.ts";
import { toErrorResult } from "../pipeline/response.ts";
import type { ReportError, SseOptions } from "../pipeline/sse.ts";
import { prepareStaticResult } from "../pipeline/staticResponse.ts";
import {
	createRouteMatcher,
	flattenRouteImplementations,
	resolveImplementationPath,
	type RuntimeImplementation,
	type RuntimeImplementationTree,
} from "../routing/match.ts";

/** What `onError` receives with an error. */
export type ErrorInfo = {
	/** The request as it was sent. */
	request: HttpRequest;
	/** The route's definition, or `undefined` when none matches. */
	route: ResolvedRoute | undefined;
};

/** The options of `createApp()` on every runtime. */
export type AppOptions = {
	/**
	 * The path the routes are served under, such as `/api`. Clients take the same
	 * `mountPath`.
	 */
	mountPath?: AbsolutePath;
	/**
	 * Called with each error, such as for logging. It can't change the response,
	 * and async work in it isn't awaited.
	 *
	 * @remarks It also receives the errors of unmatched requests, the `context`
	 * function, responses that fail validation, and event streams that fail after
	 * the response started. On Node, it also receives the errors of other streams.
	 *
	 * @see {@link https://better-rest.dev/docs/errors#report-errors}
	 */
	onError?: (error: unknown, info: ErrorInfo) => void;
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
		result: RouteResult | Response,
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
	// Only for `.static()` routes. A `Response` is cloned for each request.
	staticResult: RouteResult | Response | undefined;
};

export type RouteMatch<TRequest> = {
	route: ServedRoute<TRequest>;
	params: Record<string, string> | undefined;
};

export const serveRoutes = <TRequest, TTarget, TOutput>(
	router: RuntimeImplementationTree,
	{ mountPath, context, onError, ...options }: ServeOptions<TRequest>,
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
				staticResult: implementation.isStatic
					? prepareStaticResult(implementation, options)
					: undefined,
			};
		},
	);
	const matchRoute = createRouteMatcher(routes);

	const fail = (
		error: unknown,
		target: TTarget,
		report: ReportError | undefined,
	) => {
		try {
			report?.(error);
			return runtime.write(toErrorResult(error), target, undefined);
		} catch (cause) {
			// An error that can't be sent, such as with a bigint in its data or a
			// header the runtime rejects, is a server bug.
			return runtime.write(toErrorResult(cause), target, undefined);
		}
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
		const fixed = match?.route.staticResult;
		if (fixed) {
			const result = fixed instanceof Response ? fixed.clone() : fixed;
			return runtime.write(result, target, undefined);
		}
		const httpRequest = runtime.toHttpRequest(request);
		const report =
			onError &&
			((error: unknown) => {
				const reported: unknown = onError(error, {
					request: httpRequest,
					route: match?.route.implementation.route as ResolvedRoute | undefined,
				});
				// Nothing awaits it, so a rejection would end the Node process.
				if (isThenable(reported)) reported.then(undefined, () => {});
			});
		try {
			if (!match) throw new RouteNotFound();
			const { route, params } = match;
			const run = (value: object | undefined) =>
				executeRoute(
					route.implementation,
					httpRequest,
					value,
					() => route.readInput(request, params),
					options,
				);
			const value = (
				typeof context === "function" ? context(request, ...args) : context
			) as MaybePromise<object | undefined>;
			const result = isThenable(value) ? value.then(run) : run(value);
			return isThenable(result)
				? result
						.then((sent) => runtime.write(sent, target, report))
						.catch((error) => fail(error, target, report))
				: runtime.write(result, target, report);
		} catch (error) {
			return fail(error, target, report);
		}
	};

	return { routes, serve };
};
