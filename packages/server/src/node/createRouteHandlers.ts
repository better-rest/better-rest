import type { HttpMethod } from "@better-rest/core/contract";
import type { EmptyObject, MaybePromise } from "@better-rest/core/utils";
import type { IncomingMessage, ServerResponse } from "node:http";
import { compileRouteTree, type ResponseWriter } from "../pipeline/dispatch.ts";
import type {
	CatchAllHandleOptions,
	CreateRouteHandlersOptions,
	HandleOptions,
	OptionsArgs,
} from "../pipeline/handleOptions.ts";
import {
	createRouteMatcher,
	type RuntimeImplementationTree,
	type TreeInitialContext,
} from "../routing/match.ts";
import {
	createRequestSignal,
	nodeRequestReader,
	readRequestTarget,
} from "./request.ts";
import { fromFetchResponse } from "../pipeline/rawResponse.ts";
import { writeNodeResponse, writeNodeResult } from "./response.ts";
import { RouteError, type InterceptedRoute } from "@better-rest/core";
import {
	intercept,
	writeErrorResponse,
	type NodeInterceptor,
} from "./interceptor.ts";

// `handle` never throws: errors reject.
export type CompiledNodeRoute = NodeRoute<object> & {
	isStatic: boolean;
	definition: InterceptedRoute;
};

const nodeResponseWriter: ResponseWriter<ServerResponse, void> = {
	result: (result, response, codecs) =>
		writeNodeResult(response, result, codecs),
};

export const compileNodeRoutes = (
	router: RuntimeImplementationTree,
	options: CreateRouteHandlersOptions,
): CompiledNodeRoute[] => {
	const { routes, dispatch } = compileRouteTree(
		router,
		options,
		nodeRequestReader,
		nodeResponseWriter,
	);
	return routes.map(
		({
			method,
			path,
			definition,
			implementation,
			pathParams,
			staticResponse,
		}): CompiledNodeRoute => {
			if (staticResponse) {
				return {
					method,
					path,
					definition,
					isStatic: true,
					handle: (_request, response) =>
						writeNodeResponse(
							response,
							staticResponse instanceof Response
								? fromFetchResponse(staticResponse.clone())
								: staticResponse,
						),
				};
			}
			return {
				method,
				path,
				definition,
				isStatic: false,
				handle: (request, response, ...[handleOptions]) =>
					dispatch(
						implementation,
						pathParams,
						request,
						response,
						createRequestSignal(response),
						handleOptions,
					),
			};
		},
	);
};

/**
 * A route to register on a framework's router.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/framework-integration#route-handlers}
 */
export type NodeRoute<TContext extends object = EmptyObject> = {
	readonly method: HttpMethod;
	/** The full path, with params as `:name`. */
	readonly path: string;
	/**
	 * Handles a request the router matched to this route, and writes the
	 * response.
	 */
	readonly handle: (
		request: IncomingMessage,
		response: ServerResponse,
		...options: OptionsArgs<TContext, HandleOptions<TContext>>
	) => MaybePromise<void>;
};

/**
 * The result of the Node catch-all handler. `matched` is `false` when no route
 * matches.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/framework-integration#catch-all-handler}
 */
export type NodeRouteHandlerResult = { matched: boolean };

/**
 * Options of the Node `createRouteHandlers()` and `createCatchAllHandler()`.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/framework-integration#errors-and-interceptors}
 */
export type NodeRouteHandlersOptions = CreateRouteHandlersOptions & {
	/** Functions that run around each matched route. */
	interceptors?: readonly NodeInterceptor[];
};

// Other thrown values reject, for the framework's error handling.
const toNodeRoutes = (
	router: RuntimeImplementationTree,
	{ interceptors, ...options }: NodeRouteHandlersOptions,
): CompiledNodeRoute[] =>
	compileNodeRoutes(router, options).map((route) => {
		const { definition, handle } = route;
		if (route.isStatic) return route;
		return {
			...route,
			handle: (request, response, ...handleOptions) => {
				const handled = interceptors?.length
					? intercept(interceptors, request, response, definition, () =>
							Promise.resolve(handle(request, response, ...handleOptions)),
						)
					: handle(request, response, ...handleOptions);
				// `handle` never throws, so only a promise can carry an error.
				if (!(handled instanceof Promise)) return handled;
				return handled.catch((error: unknown) => {
					if (error instanceof RouteError && !response.headersSent) {
						return writeErrorResponse(response, error);
					}
					throw error;
				});
			},
		};
	});

/**
 * Creates one handler per route, to register on a framework's router.
 *
 * @remarks Route errors are sent as error responses. Anything else thrown
 * rejects `handle`, and the framework's error handling takes over.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/framework-integration#route-handlers}
 */
export function createRouteHandlers<TRouter extends RuntimeImplementationTree>(
	router: TRouter,
	options: NodeRouteHandlersOptions = {},
): NodeRoute<TreeInitialContext<TRouter>>[] {
	return toNodeRoutes(router, options).map(({ method, path, handle }) => ({
		method,
		path,
		handle,
	})) as NodeRoute<TreeInitialContext<TRouter>>[];
}

/**
 * Creates a handler for every request under one framework route. It passes the
 * requests it doesn't match back to the framework.
 *
 * @remarks Interceptors run only for matched requests. Errors are handled as in
 * {@link createRouteHandlers}.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/framework-integration#catch-all-handler}
 */
export function createCatchAllHandler<
	TRouter extends RuntimeImplementationTree,
>(
	router: TRouter,
	options: NodeRouteHandlersOptions = {},
): (
	request: IncomingMessage,
	response: ServerResponse,
	...options: OptionsArgs<
		TreeInitialContext<TRouter>,
		CatchAllHandleOptions<TreeInitialContext<TRouter>>
	>
) => Promise<NodeRouteHandlerResult> {
	const matchRoute = createRouteMatcher(toNodeRoutes(router, options));

	return async (request, response, ...[handleOptions]) => {
		const match = matchRoute(
			request.method ?? "GET",
			readRequestTarget(request),
			handleOptions?.mountPath,
		);
		if (!match) {
			return { matched: false };
		}

		// The matched params are passed on, so they are not parsed from the URL
		// again.
		const { route, params } = match;
		await route.handle(
			request,
			response,
			params && !handleOptions?.params
				? { ...handleOptions, params }
				: handleOptions,
		);
		return { matched: true };
	};
}
