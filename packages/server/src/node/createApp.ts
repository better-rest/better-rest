import type { AbsolutePath } from "@better-rest/core";
import type { EmptyObject, MaybePromise } from "@better-rest/core/utils";
import type { IncomingMessage, ServerResponse } from "node:http";
import { NotFound } from "../pipeline/errors.ts";
import type { CreateRouteHandlersOptions } from "../pipeline/handleOptions.ts";
import {
	createRouteMatcher,
	type RuntimeImplementationTree,
	type TreeInitialContext,
} from "../routing/match.ts";
import { compileNodeRoutes } from "./createRouteHandlers.ts";
import { readRequestTarget } from "./request.ts";
import {
	intercept,
	writeErrorResponse,
	type NodeInterceptor,
} from "./interceptor.ts";

/**
 * The `context` option of the Node {@link createApp}: the initial context, or
 * a function that returns it for a request.
 */
export type NodeAppContext<TContext extends object> =
	| TContext
	| ((request: IncomingMessage) => TContext | Promise<TContext>);

/**
 * Options of the Node `createApp()`.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/overview#options}
 */
export type CreateNodeAppOptions<TContext extends object = EmptyObject> =
	CreateRouteHandlersOptions & {
		/**
		 * The path the routes are served under, such as `/api`. Route paths do
		 * not include it.
		 */
		mountPath?: AbsolutePath;
		/**
		 * Functions that run around everything the app does for a request, with
		 * the first one outermost. They run after the route is matched and
		 * before it runs.
		 */
		interceptors?: readonly NodeInterceptor[];
		/**
		 * The initial context the routes require for each request, or a function
		 * that returns it for the request. Required when the routes require
		 * initial context.
		 */
		context?: NodeAppContext<TContext>;
	};

/**
 * A Node request listener that serves a route tree, to pass to
 * `http.createServer()`.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/overview#create-an-app}
 */
export type NodeApp = (
	request: IncomingMessage,
	response: ServerResponse,
) => Promise<void>;

/**
 * Creates a Node request listener that serves a route tree.
 *
 * @remarks Errors that no interceptor catches are written with
 * `writeErrorResponse()`: a `RouteError` as its error response, and any other
 * thrown value as an `INTERNAL_SERVER_ERROR` with the value as `cause`. If the
 * response already started, the connection is closed instead. To serve the
 * routes from a framework, use {@link createRouteHandlers} or
 * {@link createCatchAllHandler}.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/overview#create-an-app}
 */
export function createApp<
	TRouter extends RuntimeImplementationTree<EmptyObject>,
>(
	router: TRouter,
	options?: CreateNodeAppOptions<TreeInitialContext<TRouter>>,
): NodeApp;
/**
 * Creates a Node request listener that serves a route tree whose routes
 * require initial context, so `context` is required.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/overview#create-an-app}
 */
export function createApp<TRouter extends RuntimeImplementationTree>(
	router: TRouter,
	options: CreateNodeAppOptions<TreeInitialContext<TRouter>> & {
		context: NodeAppContext<TreeInitialContext<TRouter>>;
	},
): NodeApp;
export function createApp(
	router: RuntimeImplementationTree,
	options?: CreateNodeAppOptions<object>,
): NodeApp {
	const { mountPath, context, interceptors, ...routeOptions } = options ?? {};
	const matchRoute = createRouteMatcher(
		compileNodeRoutes(router, routeOptions),
	);

	// Finishes synchronously when the route can.
	const serve = (
		request: IncomingMessage,
		response: ServerResponse,
		match: ReturnType<typeof matchRoute>,
	): MaybePromise<void> => {
		// It never throws: `NOT_FOUND` rejects like other errors, so interceptors
		// observe it.
		if (!match) return Promise.reject(new NotFound());
		const { route, params } = match;
		// Static routes read no context, so the context function is not called.
		if (route.isStatic || typeof context !== "function") {
			return route.handle(request, response, { context, params });
		}
		return (async () =>
			route.handle(request, response, {
				context: await context(request),
				params,
			}))();
	};

	return async (request, response) => {
		try {
			const match = matchRoute(
				request.method ?? "GET",
				readRequestTarget(request),
				mountPath,
			);
			// Static routes are sent as they are.
			if (!interceptors?.length || match?.route.isStatic) {
				const served = serve(request, response, match);
				if (served instanceof Promise) await served;
				return;
			}
			await intercept(
				interceptors,
				request,
				response,
				match?.route.definition,
				() => Promise.resolve(serve(request, response, match)),
			);
			// An interceptor that caught an error, or skipped `next()`, may have
			// written nothing, which would leave the request open.
			if (!response.headersSent && !response.destroyed) {
				throw new Error("The interceptors finished without a response.");
			}
		} catch (error) {
			// A started response cannot change its status, so it is cut short.
			if (response.headersSent) response.destroy();
			else
				await writeErrorResponse(response, error).catch(() =>
					response.destroy(),
				);
		}
	};
}
