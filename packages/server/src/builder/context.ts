import type { Merge } from "@better-rest/core/utils";

/**
 * The initial context every route requires. Augment it with `declare module
 * "@better-rest/server"`.
 *
 * @see {@link https://better-rest.dev/docs/middleware-and-context#context}
 */
export interface DefaultContext {}

/** `TContext` with the keys of `TValues` added. */
export type ExtendContext<
	TContext extends object,
	TValues extends object,
> = Merge<TContext & TValues>;

/** `TContext` with the values middleware injects. */
export type InjectContext<
	TContext extends object,
	TInjected extends object,
> = Merge<Omit<TContext, keyof TInjected> & TInjected>;

export type ContextOption<TContext extends object> = object extends TContext
	? {
			/** The initial context the routes require. */
			context?: TContext;
		}
	: {
			/** The initial context the routes require. */
			context: TContext;
		};
