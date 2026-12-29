import type {
	RuntimeImplementationTree,
	TreeInitialContext,
} from "../routing/match.ts";
import type { HttpMethod } from "@better-rest/core/contract";
import type { EmptyObject } from "@better-rest/core/utils";
import { bodyAlreadyRead } from "../pipeline/requestHandler.ts";
import { toResponse, toUnencodedResponse } from "../pipeline/response.ts";
import { serveRoutes, type AppOptions, type Runtime } from "./serveRoutes.ts";

/**
 * Options of `createApp()`.
 *
 * @see {@link https://better-rest.dev/docs/server/serving-routes#options}
 */
export type CreateAppOptions<
	TArgs extends unknown[] = [],
	TContext extends object = EmptyObject,
> = AppOptions & {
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
 * An app that serves a route tree.
 *
 * @remarks Bun, Deno and Cloudflare Workers serve it as a default export.
 * Spread it into `Bun.serve()` to set other options. Anything else that takes a
 * Fetch handler, such as a framework, serves `fetch`.
 *
 * @see {@link https://better-rest.dev/docs/server/serving-routes#create-an-app}
 */
export type App<TArgs extends unknown[] = []> = {
	/**
	 * Serves a request. The arguments after it are passed to the `context`
	 * function.
	 */
	fetch: (request: Request, ...args: TArgs) => Promise<Response>;
	/**
	 * The handlers by path and method, for Bun's `routes` server option, so
	 * Bun's own router matches them.
	 */
	routes: Record<
		string,
		Partial<
			Record<
				HttpMethod,
				(request: Request, ...args: TArgs) => Response | Promise<Response>
			>
		>
	>;
};

type BunHeaders = Headers & {
	toJSON?: () => Record<string, string>;
};

const fetchRuntime: Runtime<Request, undefined, Response> = {
	method: (request) => request.method,
	url: (request) => request.url,
	contentType: (request) => request.headers.get("content-type") ?? "",
	// Bun's `toJSON()` builds the object natively, which is faster than iterating
	// the headers.
	headers: ({ headers }) =>
		(headers as BunHeaders).toJSON?.() ?? Object.fromEntries(headers),
	body: (request) => {
		if (request.bodyUsed) throw bodyAlreadyRead();
		return request;
	},
	bodyChunks: (request) => request.body,
	bodyUsed: (request) => request.bodyUsed,
	toHttpRequest: (request) => request,
	write: (result) => toResponse(result),
	writeUnencoded: (result) => toUnencodedResponse(result),
};

/**
 * Creates an app that serves a route tree.
 *
 * @remarks Route errors are sent as error responses, and anything else thrown
 * as `INTERNAL_SERVER_ERROR`.
 *
 * @see {@link https://better-rest.dev/docs/server/serving-routes#create-an-app}
 */
export function createApp<
	TRouter extends RuntimeImplementationTree<EmptyObject>,
	TArgs extends unknown[] = [],
>(
	router: TRouter,
	options?: CreateAppOptions<TArgs, TreeInitialContext<TRouter>>,
): App<TArgs>;
/**
 * Creates an app for routes that require initial context, so `context` is
 * required.
 *
 * @see {@link https://better-rest.dev/docs/server/serving-routes#create-an-app}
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
	options: CreateAppOptions<unknown[], object> = {},
): App<unknown[]> {
	const app = serveRoutes(router, options, fetchRuntime);

	const routes: App<unknown[]>["routes"] = {};
	for (const route of app.routes) {
		const { method, path } = route;
		const hasParams = path.includes("/:");
		(routes[path] ??= {})[method] = (request, ...args) =>
			app.serve(request, undefined, args, {
				route,
				// Bun's router attaches them, and creates the object when it's read.
				params: hasParams
					? (request as { params?: Record<string, string> }).params
					: undefined,
			});
	}
	return {
		// Bun sends the requests its router doesn't match here too. Always a
		// promise, unlike the route handlers, so it can stand in for the global
		// `fetch`.
		fetch: async (request, ...args) => app.serve(request, undefined, args),
		routes,
	};
}
