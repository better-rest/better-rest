import type { AbsolutePath, ResolvedRoute } from "@better-rest/core";
import {
	joinPrefix,
	mountPrefix,
	type HttpMethod,
} from "@better-rest/core/contract";
import { isThenable, type MaybePromise } from "@better-rest/core/utils";
import type { HttpRequest } from "../builder/httpRequest.ts";
import { InternalServerError, RouteNotFound } from "../pipeline/errors.ts";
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
import type { SseOptions } from "../pipeline/sse.ts";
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
	write: (result: Sent, target: TTarget) => MaybePromise<TOutput>;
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

// Passes an error's response to `send`. An error that can't be sent, such as with
// a bigint in its data or a header the runtime rejects, is a server bug.
const sendError = <T>(error: unknown, send: (sent: Sent) => T): T => {
	try {
		return send(toErrorResult(error));
	} catch (cause) {
		return send(toErrorResult(new InternalServerError({ cause })));
	}
};

export const serveRoutes = <TRequest, TTarget, TOutput>(
	router: RuntimeImplementationTree,
	{ mountPath, context, middleware, ...options }: ServeOptions<TRequest>,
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
		const fail = (error: unknown) =>
			sendError(error, (sent) => runtime.write(sent, target));
		try {
			const result = middleware?.length
				? runAppMiddleware(
						middleware,
						{ request: httpRequest, route, args },
						options.sse,
						() => runMatch(match, request, httpRequest, args),
						(error) => sendError(error, toReply),
					)
				: runMatch(match, request, httpRequest, args);
			return isThenable(result)
				? result.then((sent) => runtime.write(sent, target)).catch(fail)
				: runtime.write(result, target);
		} catch (error) {
			return fail(error);
		}
	};

	return { routes, serve };
};
