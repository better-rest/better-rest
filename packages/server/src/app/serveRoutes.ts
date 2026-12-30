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
import type { HttpRequestHead } from "../builder/httpRequest.ts";
import {
	asRouteError,
	InternalServerError,
	RouteNotFound,
} from "../pipeline/errors.ts";
import { executeRoute, type RouteResult } from "../pipeline/executeRoute.ts";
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
import { ServedRequest } from "../pipeline/servedRequest.ts";
import type { SseOptions } from "../pipeline/sse.ts";
import {
	createRouteMatcher,
	flattenRouteImplementations,
	resolveImplementationPath,
	type MatchedRoute,
	type RuntimeImplementation,
	type Router,
} from "../routing/match.ts";
import { runAppMiddleware, type AppMiddleware } from "./appMiddleware.ts";

/** The options of `createApp()` on every runtime. */
export type AppOptions = {
	/**
	 * Runs around every request, in order with the first one outermost.
	 *
	 * @see {@link https://better-rest.dev/docs/server/app-middleware}
	 */
	middleware?: readonly AppMiddleware[];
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
	 * @see {@link https://better-rest.dev/docs/http-behavior/validation#disabling-validation}
	 */
	disableRequestValidation?: boolean;
	/**
	 * Skips response validation. The types stay as if the schemas ran.
	 *
	 * @remarks Coercions, transforms and defaults don't apply, so disable
	 * validation only with schemas that don't change values. Errors are still
	 * validated when they're created.
	 *
	 * @see {@link https://better-rest.dev/docs/http-behavior/validation#disabling-validation}
	 */
	disableResponseValidation?: boolean;
	/** Options of event streams. */
	sse?: SseOptions;
};

// `TTarget` is what the response is written to, if the runtime has one.
export type Runtime<TRequest, TTarget, TOutput> = RequestReader<TRequest> & {
	toHttpRequest: (request: TRequest, target: TTarget) => HttpRequestHead;
	// Throws only before the response starts.
	write: (result: Sent, target: TTarget) => MaybePromise<TOutput>;
	// Writes a result that app middleware doesn't get, where the runtime has a
	// faster way than encoding it first. Throws like `write`.
	writeUnencoded?: (
		result: RouteResult | Response,
		target: TTarget,
	) => MaybePromise<TOutput>;
};

type ServeOptions<TRequest> = AppOptions & {
	context?: object | ((request: TRequest, ...args: unknown[]) => unknown);
};

type ServedRoute<TRequest> = {
	method: HttpMethod;
	path: string;
	implementation: RuntimeImplementation;
	readInput: InputReader<TRequest>;
};

type RouteMatch<TRequest> = MatchedRoute<ServedRoute<TRequest>>;

// Passes an error's response to `send`. An error that can't be sent, such as with
// a bigint in its data or a header the runtime rejects, is a server bug.
const sendError = <T>(
	thrown: unknown,
	send: (sent: Sent, error: RouteError) => T,
): T => {
	const error = asRouteError(thrown);
	try {
		return send(toErrorResult(error), error);
	} catch (cause) {
		const unsendable = new InternalServerError({ cause });
		return send(toErrorResult(unsendable), unsendable);
	}
};

export const serveRoutes = <TRequest, TTarget, TOutput>(
	router: Router,
	{ mountPath, context, middleware, ...options }: ServeOptions<TRequest>,
	runtime: Runtime<TRequest, TTarget, TOutput>,
) => {
	const initialContext =
		typeof context === "function" ? context : Object.freeze({ ...context });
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
	const definitionOf = (match: RouteMatch<TRequest> | undefined) =>
		match?.route.implementation.route as ResolvedRoute | undefined;
	const writeResult =
		runtime.writeUnencoded ??
		((result: RouteResult | Response, target: TTarget) =>
			runtime.write(encodeResult(result), target));

	const runMatch = (
		match: RouteMatch<TRequest> | undefined,
		request: TRequest,
		served: ServedRequest<TRequest>,
		getContext: () => MaybePromise<object | undefined>,
	): MaybePromise<RouteResult | Response> => {
		if (!match) throw new RouteNotFound();
		const { route, params } = match;
		const run = (value: object | undefined) =>
			executeRoute(
				route.implementation,
				served,
				value,
				() => {
					served.keepsStream = false;
					return route.readInput(request, params, served);
				},
				options,
			);
		const value = getContext();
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
		const served = new ServedRequest(
			request,
			runtime,
			runtime.toHttpRequest(request, target),
		);
		const fail = (error: unknown) =>
			sendError(error, (sent) => runtime.write(sent, target));
		const createContext = () =>
			(typeof initialContext === "function"
				? initialContext(request, ...args)
				: initialContext) as MaybePromise<object | undefined>;
		try {
			if (middleware?.length) {
				let created: { value: MaybePromise<object | undefined> } | undefined;
				const getContext = () => {
					if (!created) {
						try {
							created = { value: createContext() };
						} catch (error) {
							created = { value: Promise.reject(error) };
						}
						// Middleware can take the promise and await it later or never, and a
						// rejection that nothing handles yet would stop the process.
						if (isThenable(created.value)) created.value.then(null, () => {});
					}
					return created.value;
				};
				const sent = runAppMiddleware(
					middleware,
					{
						request: served,
						route: definitionOf(match),
						findRoute: ({
							method = runtime.method(request),
							url = runtime.url(request),
						}) => definitionOf(matchRoute(method, url)),
					},
					getContext as () => MaybePromise<object>,
					options.sse,
					() => runMatch(match, request, served, getContext),
					(error) =>
						sendError(error, (sent, cause) => ({ sent, error: cause })),
				);
				return isThenable(sent)
					? sent.then((value) => runtime.write(value, target)).catch(fail)
					: runtime.write(sent, target);
			}
			const result = runMatch(match, request, served, createContext);
			return isThenable(result)
				? result.then((value) => writeResult(value, target)).catch(fail)
				: writeResult(result, target);
		} catch (error) {
			return fail(error);
		}
	};

	return { routes, serve };
};
