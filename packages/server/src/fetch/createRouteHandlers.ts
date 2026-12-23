import type { HttpMethod } from "@better-rest/core/contract";
import type { EmptyObject, MaybePromise } from "@better-rest/core/utils";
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
import { fetchRequestReader } from "./request.ts";
import { RouteError, type InterceptedRoute } from "@better-rest/core";
import { errorResponse, intercept, type Interceptor } from "./interceptor.ts";
import {
	respondTo,
	serializeFetchResult,
	toFetchResponse,
} from "./response.ts";

/**
 * The result of the catch-all handler. `matched` is `false` when no route
 * matches.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/framework-integration#catch-all-handler}
 */
export type FetchRouteHandlerResult =
	| { matched: true; response: Response }
	| { matched: false; response: undefined };

/**
 * A route to register on a framework's router.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/framework-integration#route-handlers}
 */
export type FetchRoute<TContext extends object = EmptyObject> = {
	readonly method: HttpMethod;
	/** The full path, with params as `:name`. */
	readonly path: string;
	/** Handles a request the router matched to this route. */
	readonly handle: (
		request: Request,
		...options: OptionsArgs<TContext, HandleOptions<TContext>>
	) => MaybePromise<Response>;
	/**
	 * For `.static()` routes, the same response every time. It's one object, so
	 * send it only with a router that serves a `Response` as is.
	 */
	readonly staticResponse?: Response;
};

/**
 * Options of the Fetch `createRouteHandlers()` and `createCatchAllHandler()`.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/framework-integration#errors-and-interceptors}
 */
export type FetchRouteHandlersOptions = CreateRouteHandlersOptions & {
	/** Functions that run around each matched route. */
	interceptors?: readonly Interceptor[];
};

// Other thrown values reject, for the framework's error handling.
const sendRouteError = (error: unknown): MaybePromise<Response> =>
	error instanceof RouteError ? errorResponse(error) : Promise.reject(error);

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
	options: FetchRouteHandlersOptions = {},
): FetchRoute<TreeInitialContext<TRouter>>[] {
	const { interceptors, ...compileOptions } = options;
	return compileFetchRoutes(router, compileOptions, interceptors).map(
		({ method, path, definition, handle, staticResponse }) => ({
			method,
			path,
			staticResponse,
			handle: (request, ...handleOptions) => {
				if (staticResponse !== undefined) {
					// A static route's `handle` only copies the response.
					return respondTo(request, handle(request) as Response);
				}
				let response: MaybePromise<Response>;
				try {
					response = interceptors?.length
						? intercept(interceptors, request, definition, [], (current) =>
								handle(current, ...handleOptions),
							)
						: handle(request, ...handleOptions);
					if (response instanceof Promise) {
						response = response.catch(sendRouteError);
					}
				} catch (error) {
					response = sendRouteError(error);
				}
				return respondTo(request, response);
			},
		}),
	);
}

// `handle` throws or rejects with any error, for its caller to send.
export type CompiledFetchRoute = Omit<FetchRoute<object>, "handle"> & {
	handle: (
		request: Request,
		options?: HandleOptions<object>,
	) => MaybePromise<Response>;
	definition: InterceptedRoute;
};

export const compileFetchRoutes = (
	router: RuntimeImplementationTree,
	options: CreateRouteHandlersOptions,
	interceptors: readonly Interceptor[] | undefined,
): CompiledFetchRoute[] =>
	compileRouteTree(
		router,
		options,
		fetchRequestReader,
		serializeFetchResult,
		interceptors?.length ? undefined : errorResponse,
	).map(({ handle, staticResponse, ...route }): CompiledFetchRoute => {
		if (!staticResponse) {
			return {
				...route,
				handle: (request, handleOptions) =>
					handle(request, undefined, handleOptions),
			};
		}
		const createResponse = () =>
			staticResponse instanceof Response
				? staticResponse.clone()
				: toFetchResponse(staticResponse);
		return {
			...route,
			handle: createResponse,
			staticResponse: createResponse(),
		};
	});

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
	options: FetchRouteHandlersOptions = {},
): (
	request: Request,
	...options: OptionsArgs<
		TreeInitialContext<TRouter>,
		CatchAllHandleOptions<TreeInitialContext<TRouter>>
	>
) => Promise<FetchRouteHandlerResult> {
	const matchRoute = createRouteMatcher(
		createRouteHandlers<RuntimeImplementationTree>(router, options),
	);

	return async (request, ...[handleOptions]) => {
		const match = matchRoute(
			request.method,
			request.url,
			handleOptions?.mountPath,
		);
		if (!match) {
			return { matched: false, response: undefined };
		}

		// The matched params are passed on, so they are not parsed from the URL
		// again and params another router attached to the request are ignored.
		const { route, params } = match;
		return {
			matched: true,
			response: await route.handle(
				request,
				params && !handleOptions?.params
					? { ...handleOptions, params }
					: handleOptions,
			),
		};
	};
}
