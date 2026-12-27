import type { EmptyObject } from "@better-rest/core/utils";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
	serveRoutes,
	type AppOptions,
	type DeclaredArgs,
} from "../app/serveRoutes.ts";
import type {
	RuntimeImplementationTree,
	TreeInitialContext,
} from "../routing/match.ts";
import { nodeReader } from "./request.ts";
import { writeResult } from "./response.ts";

/** The `context` option of the Node {@link createApp}. */
export type NodeAppContext<TArgs extends unknown[], TContext extends object> =
	| TContext
	| ((
			request: IncomingMessage,
			...args: TArgs
	  ) => TContext | Promise<TContext>);

/**
 * Options of the Node `createApp()`.
 *
 * @see {@link https://better-rest.dev/docs/server/serving-routes#options}
 */
export type CreateNodeAppOptions<
	TArgs extends unknown[] = [],
	TContext extends object = EmptyObject,
> = AppOptions<TArgs> & {
	/**
	 * The initial context the routes require, or a function that returns it for
	 * each request. Required when any route declares initial context.
	 *
	 * @remarks The function also receives what's passed after the response.
	 */
	context?: NodeAppContext<TArgs, TContext>;
};

/**
 * A request listener that serves a route tree. The arguments after the response
 * are passed to the `context` function.
 *
 * @see {@link https://better-rest.dev/docs/server/serving-routes#node}
 */
export type NodeApp<TArgs extends unknown[] = []> = (
	request: IncomingMessage,
	response: ServerResponse,
	...args: TArgs
) => void | Promise<void>;

/**
 * Creates a request listener for Node's HTTP server, or a framework that uses
 * Node's request and response.
 *
 * @see {@link https://better-rest.dev/docs/server/serving-routes#node}
 */
export function createApp<
	TRouter extends RuntimeImplementationTree<EmptyObject>,
	TArgs extends unknown[] = [],
>(
	router: TRouter,
	options?: CreateNodeAppOptions<TArgs, TreeInitialContext<TRouter>>,
): NodeApp<DeclaredArgs<TArgs>>;
/**
 * Creates a request listener for routes that require initial context, so
 * `context` is required.
 *
 * @see {@link https://better-rest.dev/docs/server/serving-routes#node}
 */
export function createApp<
	TRouter extends RuntimeImplementationTree,
	TArgs extends unknown[] = [],
>(
	router: TRouter,
	options: CreateNodeAppOptions<TArgs, TreeInitialContext<TRouter>> & {
		context: NodeAppContext<TArgs, TreeInitialContext<TRouter>>;
	},
): NodeApp<DeclaredArgs<TArgs>>;
export function createApp(
	router: RuntimeImplementationTree,
	options: CreateNodeAppOptions<unknown[], object> = {},
): NodeApp<unknown[]> {
	const app = serveRoutes(router, options, {
		...nodeReader,
		write: writeResult,
	});
	return (request, response, ...args) => app.serve(request, response, args);
}
