import type { AbsolutePath } from "@better-rest/core";
import { joinPrefix, type HttpMethod } from "@better-rest/core/contract";
import type { EmptyObject, MaybePromise } from "@better-rest/core/utils";
import type {
	RuntimeImplementationTree,
	TreeInitialContext,
} from "../routing/match.ts";
import { createRouteMatcher } from "../routing/match.ts";
import { RouteNotFound } from "../pipeline/errors.ts";
import { mapMaybePromise } from "../pipeline/maybePromise.ts";
import type { CreateRouteHandlersOptions } from "../pipeline/handleOptions.ts";
import {
	compileFetchRoutes,
	type CompiledFetchRoute,
} from "./createRouteHandlers.ts";

type Match = { route: CompiledFetchRoute; params?: Record<string, string> };
import { errorResponse, intercept, type Interceptor } from "./interceptor.ts";
import { respondTo } from "./response.ts";

/**
 * Options of `createApp()`.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/overview#options}
 */
export type CreateAppOptions<
	TArgs extends unknown[] = [],
	TContext extends object = EmptyObject,
> = CreateRouteHandlersOptions & {
	/**
	 * The path the routes are served under, such as `/api`. Clients take the same
	 * `mountPath`.
	 */
	mountPath?: AbsolutePath;
	/** Functions that run around every request. */
	interceptors?: readonly Interceptor[];
	/**
	 * The initial context the routes require, or a function that returns it for
	 * each request. Required when any route declares initial context.
	 *
	 * @remarks The function also receives what the runtime passes after the
	 * request, such as Cloudflare Workers' `env`.
	 */
	context?: AppContext<TArgs, TContext>;
};

export type AppContext<TArgs extends unknown[], TContext extends object> =
	| TContext
	| ((request: Request, ...args: TArgs) => TContext | Promise<TContext>);

/**
 * A Fetch app that serves a route tree.
 *
 * @remarks Bun, Deno and Cloudflare Workers serve it as a default export.
 * Spread it into `Bun.serve()` to set other options.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/overview#create-an-app}
 */
export type App<TArgs extends unknown[] = []> = {
	/**
	 * Serves a request. The arguments after it are passed to the `context`
	 * function.
	 */
	fetch: (request: Request, ...args: TArgs) => Promise<Response>;
	/**
	 * The routes for Bun's `routes` server option, so Bun's own router matches
	 * them. Other runtimes ignore it.
	 */
	routes: Record<
		string,
		Partial<
			Record<
				HttpMethod | "OPTIONS",
				| ((request: Request, ...args: TArgs) => Response | Promise<Response>)
				| Response
			>
		>
	>;
};

/**
 * Creates a Fetch app that serves a route tree.
 *
 * @remarks Route errors are sent as error responses, and anything else thrown
 * as `INTERNAL_SERVER_ERROR`. To serve the routes from a framework, use {@link
 * createRouteHandlers} or {@link createCatchAllHandler}.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/overview#create-an-app}
 */
export function createApp<
	TRouter extends RuntimeImplementationTree<EmptyObject>,
	TArgs extends unknown[] = [],
>(
	router: TRouter,
	options?: CreateAppOptions<TArgs, TreeInitialContext<TRouter>>,
): App<TArgs>;
/**
 * Creates a Fetch app for routes that require initial context, so `context` is
 * required.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/overview#create-an-app}
 */
export function createApp<
	TRouter extends RuntimeImplementationTree,
	TArgs extends unknown[] = [],
>(
	router: TRouter,
	options: CreateAppOptions<TArgs, TreeInitialContext<TRouter>> & {
		context: AppContext<TArgs, TreeInitialContext<TRouter>>;
	},
): App<TArgs>;
export function createApp(
	router: RuntimeImplementationTree,
	options?: CreateAppOptions<unknown[], object>,
): App<unknown[]> {
	const { mountPath, context, interceptors, ...compileOptions } = options ?? {};
	const compiled = compileFetchRoutes(router, compileOptions);
	const matchRoute = createRouteMatcher(compiled);
	const matchRequest = (request: Request): Match | undefined =>
		matchRoute(request.method, request.url, mountPath);
	// Errors reject instead of being thrown, `ROUTE_NOT_FOUND` included, so
	// interceptors observe them.
	const serve = (
		request: Request,
		args: unknown[],
		match: Match | undefined,
	): MaybePromise<Response> => {
		if (!match) return Promise.reject(new RouteNotFound());
		const { route, params } = match;
		if (route.staticResponse) return route.handle(request);
		// The matched params are passed on, so they are not parsed again.
		if (typeof context !== "function") {
			return route.handle(request, { context, params });
		}
		// A synchronous context function keeps the request synchronous.
		try {
			return mapMaybePromise(context(request, ...args), (value) =>
				route.handle(request, { context: value, params }),
			);
		} catch (error) {
			return Promise.reject(error);
		}
	};

	// Interceptors and a route that all respond synchronously are sent without a
	// promise.
	const run = (
		request: Request,
		args: unknown[],
		match: Match | undefined,
	): MaybePromise<Response> => {
		const response =
			interceptors?.length && !match?.route.staticResponse
				? intercept(
						interceptors,
						request,
						match?.route.definition,
						args,
						(current) => serve(current, args, match),
					)
				: serve(request, args, match);
		return respondTo(
			request,
			response instanceof Promise ? response.catch(errorResponse) : response,
		);
	};

	const routes: App<unknown[]>["routes"] = {};
	const mountPrefix = mountPath?.endsWith("/")
		? ((mountPath.slice(0, -1) || undefined) as AbsolutePath | undefined)
		: mountPath;
	for (const route of compiled) {
		const path = joinPrefix(mountPrefix, route.path as AbsolutePath);
		// Bun attaches the params to the request, so they are read from there. Bun
		// answers a method a path lacks itself, so `OPTIONS` reaches the
		// interceptors only through an entry.
		const methods = (routes[path] ??= {
			OPTIONS: (request, ...args) => run(request, args, undefined),
		});
		const match: Match = { route };
		methods[route.method] =
			route.staticResponse ?? ((request, ...args) => run(request, args, match));
	}

	return {
		// Bun sends the requests its router doesn't match here too. Always a
		// promise, unlike the route handlers, so `fetch` can stand in for the
		// global `fetch`.
		fetch: async (request, ...args) => {
			let match: Match | undefined;
			try {
				match = matchRequest(request);
			} catch (error) {
				return respondTo(request, errorResponse(error));
			}
			return run(request, args, match);
		},
		routes,
	};
}
