import type { AbsolutePath, BodyCodec } from "@better-rest/core";
import type { EmptyObject } from "@better-rest/core/utils";
import type { SseOptions } from "./sse.ts";

/**
 * The codec, validation and stream options of apps and framework handlers.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/overview#options}
 */
export type CreateRouteHandlersOptions = {
	/** Codecs for other body formats, the same as the client's. */
	bodyCodecs?: readonly BodyCodec[];
	/**
	 * Skips request validation. The types stay as if the schemas ran.
	 *
	 * @remarks Coercions, transforms and defaults don't apply, so disable
	 * validation only with schemas that don't change values.
	 *
	 * @see {@link http-behavior/validation#disabling-validation}
	 */
	disableRequestValidation?: boolean;
	/**
	 * Skips response validation. The types stay as if the schemas ran.
	 *
	 * @remarks Coercions, transforms and defaults don't apply, so disable
	 * validation only with schemas that don't change values. Errors are still
	 * validated when they're created.
	 *
	 * @see {@link http-behavior/validation#disabling-validation}
	 */
	disableResponseValidation?: boolean;
	/** Keepalive and data format of event streams. */
	sse?: SseOptions;
};

export type ContextOption<TContext extends object> = object extends TContext
	? {
			/** The initial context the routes require, such as the framework's user. */
			context?: TContext;
		}
	: {
			/** The initial context the routes require, such as the framework's user. */
			context: TContext;
		};

/**
 * Options that both kinds of framework handler take on each request.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/framework-integration#handle-options}
 */
export type HandleOptions<TContext extends object = EmptyObject> =
	ContextOption<TContext> & {
		/**
		 * Path params, for when the URL doesn't contain the route path, such as
		 * after a rewrite. By default they're read from the framework, such as
		 * `req.params`, or the URL.
		 */
		params?: Record<string, string>;
		/**
		 * A body the framework already parsed, such as with `express.json()`. It's
		 * still validated.
		 */
		body?: unknown;
	};

/**
 * Options that the catch-all handler takes on each request.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/framework-integration#handle-options}
 */
export type CatchAllHandleOptions<TContext extends object = EmptyObject> =
	HandleOptions<TContext> & {
		/**
		 * The path the handler is mounted under, such as `/api`. Requests outside
		 * it are unmatched.
		 */
		mountPath?: AbsolutePath;
	};

export type OptionsArgs<
	TContext extends object,
	TOptions,
> = object extends TContext ? [options?: TOptions] : [options: TOptions];
