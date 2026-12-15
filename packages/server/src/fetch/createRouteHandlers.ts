import type { HttpMethod } from "@better-rest/core/contract";
import type { EmptyObject, MaybePromise } from "@better-rest/core/utils";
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

const fetchResponseWriter: ResponseWriter<undefined, Response> = {
	result: (result, _target, codecs) => serializeFetchResult(result, codecs),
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
const toErrorResponse = (error: unknown) => {
	if (error instanceof RouteError) return errorResponse(error);
	throw error;
};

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
	return compileFetchRoutes(router, compileOptions).map(
		({ method, path, definition, handle, staticResponse }) => ({
			method,
			path,
			staticResponse,
			handle: (request, ...handleOptions) => {
				if (staticResponse !== undefined) {
					return respondTo(request, handle(request, ...handleOptions));
				}
				const response = interceptors?.length
					? intercept(interceptors, request, definition, [], (current) =>
							Promise.resolve(handle(current, ...handleOptions)),
						)
					: handle(request, ...handleOptions);
				// `handle` never throws, so only a promise can carry an error.
				return respondTo(
					request,
					response instanceof Promise
						? response.catch(toErrorResponse)
						: response,
				);
			},
		}),
	);
}

// `handle` never throws: errors reject.
export type CompiledFetchRoute = FetchRoute<object> & {
	definition: InterceptedRoute;
};

export const compileFetchRoutes = (
	router: RuntimeImplementationTree,
	options: CreateRouteHandlersOptions,
): CompiledFetchRoute[] => {
	const { routes, dispatch } = compileRouteTree(
		router,
		options,
		fetchRequestReader,
		fetchResponseWriter,
	);

	return routes.map(
		({
			method,
			path,
			definition,
			implementation,
			pathParams,
			staticResponse,
		}): CompiledFetchRoute => {
			if (staticResponse) {
				const createResponse = () =>
					staticResponse instanceof Response
						? staticResponse.clone()
						: toFetchResponse(staticResponse);
				return {
					method,
					path,
					definition,
					handle: (_request: Request, ..._options: unknown[]) =>
						createResponse(),
					staticResponse: createResponse(),
				};
			}
			return {
				method,
				path,
				definition,
				handle: (request, ...[handleOptions]) =>
					dispatch(
						implementation,
						pathParams,
						request,
						undefined,
						request.signal,
						handleOptions,
					),
			};
		},
	);
};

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
