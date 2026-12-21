import type { AbsolutePath } from "@better-rest/core";
import type { EmptyObject, MaybePromise } from "@better-rest/core/utils";
import type { IncomingMessage, ServerResponse } from "node:http";
import { RouteNotFound } from "../pipeline/errors.ts";
import { mapMaybePromise } from "../pipeline/maybePromise.ts";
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

/** The `context` option of the Node {@link createApp}. */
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
		 * The path the routes are served under, such as `/api`. Clients take the
		 * same `mountPath`.
		 */
		mountPath?: AbsolutePath;
		/** Functions that run around every request. */
		interceptors?: readonly NodeInterceptor[];
		/**
		 * The initial context the routes require, or a function that returns it for
		 * each request. Required when any route declares initial context.
		 */
		context?: NodeAppContext<TContext>;
	};

/**
 * A request listener that serves a route tree, for `http.createServer()`.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/overview#node}
 */
export type NodeApp = (
	request: IncomingMessage,
	response: ServerResponse,
) => Promise<void>;

/**
 * Creates a Node request listener that serves a route tree.
 *
 * @remarks Route errors are sent as error responses, and anything else thrown
 * as `INTERNAL_SERVER_ERROR`. An error after the response started closes the
 * response instead. To serve the routes from a framework, use {@link
 * createRouteHandlers} or {@link createCatchAllHandler}.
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
 * Creates a Node request listener for routes that require initial context, so
 * `context` is required.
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

	const serve = (
		request: IncomingMessage,
		response: ServerResponse,
		match: ReturnType<typeof matchRoute>,
	): MaybePromise<void> => {
		// Rejects like other errors, so interceptors observe it.
		if (!match) return Promise.reject(new RouteNotFound());
		const { route, params } = match;
		// Static routes read no context.
		if (route.isStatic || typeof context !== "function") {
			return route.handle(request, response, { context, params });
		}
		// A synchronous context function keeps the request synchronous.
		try {
			return mapMaybePromise(context(request), (value) =>
				route.handle(request, response, { context: value, params }),
			);
		} catch (error) {
			return Promise.reject(error);
		}
	};

	return async (request, response) => {
		try {
			const match = matchRoute(
				request.method ?? "GET",
				readRequestTarget(request),
				mountPath,
			);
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
				() => serve(request, response, match),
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
				// An error that can't be encoded is sent as an internal error, so this
				// fails only when the write does, such as on a closed socket.
				await writeErrorResponse(response, error).catch(() =>
					response.destroy(),
				);
		}
	};
}
