import type { HttpMethod } from "@better-rest/core/contract";
import type { EmptyObject, MaybePromise } from "@better-rest/core/utils";
import type { IncomingMessage, ServerResponse } from "node:http";
import { compileRouteTree } from "../pipeline/requestHandler.ts";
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
import { nodeRequestReader, readRequestTarget } from "./request.ts";
import { fromFetchResponse } from "../pipeline/rawResponse.ts";
import { writeNodeResponse, writeNodeResult } from "./response.ts";
import { RouteError, type InterceptedRoute } from "@better-rest/core";
import {
	intercept,
	writeErrorResponse,
	type NodeInterceptor,
} from "./interceptor.ts";

// `handle` throws or rejects with any error, for its caller to send.
export type CompiledNodeRoute = Omit<NodeRoute<object>, "handle"> & {
	handle: (
		request: IncomingMessage,
		response: ServerResponse,
		options?: HandleOptions<object>,
	) => MaybePromise<void>;
	isStatic: boolean;
	definition: InterceptedRoute;
};

export const compileNodeRoutes = (
	router: RuntimeImplementationTree,
	options: CreateRouteHandlersOptions,
	interceptors: readonly NodeInterceptor[] | undefined,
): CompiledNodeRoute[] =>
	compileRouteTree(
		router,
		options,
		nodeRequestReader,
		writeNodeResult,
		interceptors?.length
			? undefined
			: (error, response: ServerResponse) =>
					writeErrorResponse(response, error),
	).map(({ handle, staticResponse, ...route }): CompiledNodeRoute => ({
		...route,
		isStatic: staticResponse !== undefined,
		handle: staticResponse
			? (_request, response) =>
					writeNodeResponse(
						response,
						staticResponse instanceof Response
							? fromFetchResponse(staticResponse.clone())
							: staticResponse,
					)
			: handle,
	}));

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
	compileNodeRoutes(router, options, interceptors).map((route) => {
		const { definition, handle } = route;
		if (route.isStatic) return route;
		return {
			...route,
			handle: (request, response, ...handleOptions) => {
				const sendRouteError = (error: unknown): Promise<void> =>
					error instanceof RouteError && !response.headersSent
						? writeErrorResponse(response, error)
						: Promise.reject(error);
				try {
					const handled = interceptors?.length
						? intercept(interceptors, request, response, definition, () =>
								handle(request, response, ...handleOptions),
							)
						: handle(request, response, ...handleOptions);
					return handled instanceof Promise
						? handled.catch(sendRouteError)
						: handled;
				} catch (error) {
					return sendRouteError(error);
				}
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
