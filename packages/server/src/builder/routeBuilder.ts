import {
	defaultRouteState,
	RouteBuilder,
	type BuilderFor,
	type BuilderKind,
	type BuilderState,
	type DefinitionFor,
	type DefinitionWithMethod,
	type HttpMethod,
	type NextState,
	type AvailableCheck,
	type RootBuilderState,
	type RouteDefinition,
	type ServerRequest,
} from "@better-rest/core/contract";
import type { EmptyObject, MaybePromise, Merge } from "@better-rest/core/utils";
import type { DefaultContext, ExtendContext } from "./context.ts";
import type {
	AllowedHandlerResult,
	ContextAfterGuard,
	ContextAfterMiddleware,
	ContextFields,
	DefinedGuardRequest,
	DefinedMiddlewareRequest,
	GuardRequest,
	GuardResult,
	HasDefinedResponses,
	InferredRoute,
	MiddlewareRequest,
	MiddlewareResponse,
	RouteRequest,
	RuntimeRouteHandler,
	ServerRouteBuilderState,
	ValidHandlerResult,
} from "./routeBuilder.types.ts";
// The root defaults to POST.
type HandlerRoute<TState extends BuilderState> = DefinitionWithMethod<
	TState,
	TState["method"] extends HttpMethod ? TState["method"] : "POST"
>;

// The input and errors that this builder's routes have.
type DefinedFields<TState extends BuilderState> = Merge<
	ServerRequest<HandlerRoute<TState>> &
		Pick<HandlerRoute<TState>, Extract<"errors", keyof HandlerRoute<TState>>>
>;

// Handler types are not exported, so emitted definitions of completed routes
// expand to plain objects instead of referencing internal aliases. For the same
// reason, `HandlerMethodFor` lives here rather than in routeBuilder.types.ts.
type HandlerFor<
	TRoute extends RouteDefinition,
	TContext extends object,
	TResult,
> = (request: RouteRequest<TRoute, TContext>) => TResult;

type HandledRoute<
	TRoute extends RouteDefinition,
	TInitial extends object,
	TContext extends object,
	TResult,
> = {
	readonly "~betterrest": Merge<
		(HasDefinedResponses<TRoute> extends true
			? TRoute
			: InferredRoute<TRoute, TResult>) & {
			readonly handler: HandlerFor<TRoute, TContext, TResult>;
		} & ContextFields<TInitial, TContext>
	>;
};

/** The `handler()` method that completes a route. */
export type HandlerMethodFor<
	TRoute extends RouteDefinition,
	TInitial extends object = EmptyObject,
	TContext extends object = TInitial,
> = {
	handler<const TResult extends AllowedHandlerResult<TRoute>>(
		handler: HandlerFor<TRoute, TContext, TResult> &
			ValidHandlerResult<TRoute, TResult>,
	): HandledRoute<TRoute, TInitial, TContext, TResult>;
};

// A guard would otherwise be typed with context that `.use()` injects later.
type AfterUse<TState extends BuilderState> = NextState<
	TState,
	{ omit: TState["omit"] | "guard" }
>;

/** Maps a builder state to the server route builder type. */
export interface ServerRouteBuilderKind<
	TInitial extends object = EmptyObject,
	TContext extends object = TInitial,
> extends BuilderKind {
	readonly builder: this["state"] extends infer TState extends BuilderState
		? ServerRouteBuilder<TState, TInitial, TContext>
		: never;
}

export const appendStep = (
	state: ServerRouteBuilderState,
	steps: "guards" | "middleware",
	step: (request: never) => unknown,
): ServerRouteBuilderState => ({
	...state,
	[steps]: [...(state[steps] ?? []), step as RuntimeRouteHandler],
});

/** The route builder, with handlers and middleware. */
export class ServerRouteBuilder<
	TState extends BuilderState = RootBuilderState,
	TInitial extends object = EmptyObject,
	TContext extends object = TInitial,
> extends RouteBuilder<TState, ServerRouteBuilderKind<TInitial, TContext>> {
	/** The route's definition. */
	declare readonly "~betterrest": DefinitionFor<TState> &
		ContextFields<TInitial, TContext>;

	constructor(state: ServerRouteBuilderState = {}) {
		super(state);
	}

	protected override clone(state: ServerRouteBuilderState): never {
		return new ServerRouteBuilder(state) as never;
	}

	/** Attaches the server handler that completes the route. @see {@link https://better-rest.dev/docs/route-builder#responses} */
	handler<const TResult extends AllowedHandlerResult<HandlerRoute<TState>>>(
		handler: HandlerFor<HandlerRoute<TState>, TContext, TResult> &
			ValidHandlerResult<HandlerRoute<TState>, TResult>,
	): HandledRoute<HandlerRoute<TState>, TInitial, TContext, TResult> {
		return this.clone({ ...defaultRouteState(this["~betterrest"]), handler });
	}

	/** Adds a guard, which decides whether the caller can use the route before the request's input is read. It throws to reject, and can return `{ context }` to add values. Add it before `.use()`. @see {@link https://better-rest.dev/docs/middleware-and-context#guards} */
	guard<TResult extends MaybePromise<GuardResult>>(
		this: AvailableCheck<TState, "guard"> & this,
		guard: (request: GuardRequest<HandlerRoute<TState>, TContext>) => TResult,
	): [TResult] extends [unknown]
		? BuilderFor<
				ServerRouteBuilderKind<
					TInitial,
					ContextAfterGuard<TContext, Awaited<TResult>>
				>,
				TState
			>
		: never {
		return this.clone(appendStep(this["~betterrest"], "guards", guard));
	}

	/** Adds middleware, which runs after the request is validated and returns the response of `next()` or `respond()`. @see {@link https://better-rest.dev/docs/middleware-and-context#add-middleware} */
	use<TResult extends MaybePromise<MiddlewareResponse>>(
		middleware: (
			request: MiddlewareRequest<HandlerRoute<TState>, TContext>,
		) => TResult,
	): [TResult] extends [unknown]
		? BuilderFor<
				ServerRouteBuilderKind<
					TInitial,
					ContextAfterMiddleware<TContext, Awaited<TResult>>
				>,
				AfterUse<TState>
			>
		: never {
		return this.clone(
			appendStep(this["~betterrest"], "middleware", middleware),
		);
	}

	/** Defines a guard to add to several routes with `.guard()`, typed by what this builder declares. A route must declare what the guard reads. @see {@link https://better-rest.dev/docs/middleware-and-context#define-once} */
	defineGuard<TResult extends MaybePromise<GuardResult>>(
		guard: (
			request: DefinedGuardRequest<
				DefinedFields<TState>,
				TContext,
				TState["metaShape"]
			>,
		) => TResult,
	): (
		request: DefinedGuardRequest<
			DefinedFields<TState>,
			TContext,
			TState["metaShape"]
		>,
	) => TResult {
		return guard;
	}

	/** Defines middleware to add to several routes with `.use()`, typed by what this builder declares. A route must declare what the middleware reads. @see {@link https://better-rest.dev/docs/middleware-and-context#define-once} */
	defineMiddleware<TResult extends MaybePromise<MiddlewareResponse>>(
		middleware: (
			request: DefinedMiddlewareRequest<
				DefinedFields<TState>,
				TContext,
				TState["metaShape"]
			>,
		) => TResult,
	): (
		request: DefinedMiddlewareRequest<
			DefinedFields<TState>,
			TContext,
			TState["metaShape"]
		>,
	) => TResult {
		return middleware;
	}

	/** Declares initial context the server provides for every request. @see {@link https://better-rest.dev/docs/middleware-and-context#context} */
	$context<TValues extends object>(): BuilderFor<
		ServerRouteBuilderKind<
			ExtendContext<TInitial, TValues>,
			ExtendContext<TContext, TValues>
		>,
		TState
	> {
		return this as never;
	}
}

/**
 * Defines routes with handlers.
 *
 * @remarks Every call returns a new builder, so you can use a partial route as
 * a base. Without `.response()`, responses are inferred from the handler.
 *
 * @see {@link https://better-rest.dev/docs/route-builder}
 */
export const route: BuilderFor<
	ServerRouteBuilderKind<DefaultContext, DefaultContext>,
	RootBuilderState
> = new ServerRouteBuilder<RootBuilderState, DefaultContext, DefaultContext>();
