import type { AbsolutePath, BodyCodec } from "@better-rest/core";
import type { EmptyObject } from "@better-rest/core/utils";
import type { SseOptions } from "./sse.ts";

/**
 * Options of `createApp()`, `createRouteHandlers()` and
 * `createCatchAllHandler()` for codecs, validation and streams.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/overview#options}
 */
export type CreateRouteHandlersOptions = {
	/**
	 * Codecs for other body formats, selected before the built-in ones. Pass
	 * the same codecs as the client's.
	 */
	bodyCodecs?: readonly BodyCodec[];
	/**
	 * Skips request validation. Handlers receive the request as it arrived, but
	 * the types stay as if the schemas ran. The schemas still type the routes
	 * and document them in OpenAPI.
	 *
	 * @remarks Coercions, transforms and defaults don't apply, so keep
	 * validation on for schemas that change values. See {@link https://better-rest.vercel.app/docs/http-behavior/validation#disabling-validation}.
	 *
	 * @default false
	 */
	disableRequestValidation?: boolean;
	/**
	 * Skips response validation. The handler's output is sent as it is. The
	 * schemas still type the routes and document them in OpenAPI.
	 *
	 * @remarks Coercions, transforms and defaults don't apply, so keep
	 * validation on for schemas that change values. Errors are validated when
	 * they're created, so their `data` and headers are validated either way.
	 * See {@link https://better-rest.vercel.app/docs/http-behavior/validation#disabling-validation}.
	 *
	 * @default false
	 */
	disableResponseValidation?: boolean;
	/**
	 * Options of Server-Sent Event responses. A `respond()` call's `sse` option
	 * overrides `keepAlive` and `initialComment` for its stream.
	 */
	sse?: SseOptions;
};

/**
 * The `context` option of a route tree's handlers: required when its routes
 * require initial context.
 */
export type ContextOption<TContext extends object> = object extends TContext
	? {
			/** The initial context the routes require, provided before middleware runs. */
			context?: TContext;
		}
	: {
			/** The initial context the routes require, provided before middleware runs. */
			context: TContext;
		};

/**
 * Options for each request a route handler or the catch-all handler handles.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/framework-integration#handle-options}
 */
export type HandleOptions<TContext extends object = EmptyObject> =
	ContextOption<TContext> & {
		/**
		 * Percent-decoded path params, for requests whose URL doesn't contain the
		 * route path. By default, the handler uses the params a router set as
		 * `request.params`, as Bun and Express do, or else reads them from the
		 * request URL.
		 */
		params?: Record<string, string>;
		/**
		 * An already decoded request body, such as one parsed by a framework's body
		 * parser. The handler then skips reading the body, and validates this
		 * value with the route's body schema.
		 */
		body?: unknown;
	};

/**
 * Per-request options for the catch-all handler.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/framework-integration#catch-all-handler}
 */
export type CatchAllHandleOptions<TContext extends object = EmptyObject> =
	HandleOptions<TContext> & {
		/**
		 * The path the catch-all handler is mounted at, such as `/api`. Requests
		 * outside it are unmatched, and it is removed from the request path before
		 * matching. Route paths do not include it.
		 */
		mountPath?: AbsolutePath;
	};

/** Options, which are required when the routes require initial context. */
export type OptionsArgs<
	TContext extends object,
	TOptions,
> = object extends TContext ? [options?: TOptions] : [options: TOptions];
