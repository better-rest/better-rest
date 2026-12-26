import {
	defaultRouteState,
	RouteBuilder,
	type BuilderFor,
	type BuilderKind,
	type BuilderState,
	type DefinitionFor,
	type DefinitionWithMethod,
	type HttpMethod,
	type AvailableCheck,
	type RootBuilderState,
	type RouteDefinition,
	type ServerRequest,
} from "@better-rest/core/contract";
import type { EmptyObject, MaybePromise, Merge } from "@better-rest/core/utils";
import type { DefaultContext, ExtendContext } from "./context.ts";
import type {
	AllowedHandlerResult,
	AnyReusableMiddleware,
	ContextAfterInline,
	ContextAfterReusable,
	ContextFields,
	HasDefinedResponses,
	InferredRoute,
	InitialAfterReusable,
	MiddlewareRequest,
	MiddlewareResponse,
	RequestFields,
	ReusableMiddleware,
	ReusableMiddlewareRequest,
	RouteRequest,
	RuntimeRouteHandler,
	ServerRouteBuilderState,
	ValidHandlerResult,
	ValidStaticResult,
	WithoutInput,
	WithUnknownInput,
} from "./routeBuilder.types.ts";
// The root defaults to POST.
type HandlerRoute<TState extends BuilderState> = DefinitionWithMethod<
	TState,
	TState["method"] extends HttpMethod ? TState["method"] : "POST"
>;

type RouteErrorsOf<TValue> = TValue extends { errors: infer TErrors }
	? TErrors
	: EmptyObject;

type ReusableRequestFor<
	TState extends BuilderState,
	TRequest extends RequestFields,
> = Merge<
	Omit<ServerRequest<HandlerRoute<TState>>, keyof TRequest> &
		Omit<TRequest, "errors"> & {
			errors: Merge<
				RouteErrorsOf<HandlerRoute<TState>> & RouteErrorsOf<TRequest>
			>;
		}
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

/** The `static()` method that completes a route with the same response for every request. */
export type StaticMethodFor<
	TRoute extends RouteDefinition,
	TInitial extends object = EmptyObject,
	TContext extends object = TInitial,
> = {
	static<const TResult extends AllowedHandlerResult<TRoute>>(
		value: TResult & ValidStaticResult<TRoute, TResult>,
	): HandledRoute<TRoute, TInitial, TContext, TResult>;
};

type WithoutMethods<TState extends BuilderState, TName extends string> = {
	[TKey in keyof BuilderState]: TKey extends "omit"
		? TState["omit"] | TName
		: TState[TKey];
};

// The core builder's steps leave `static()` out of routes with request input,
// and middleware leaves it out here.
type AfterUseBeforeValidation<TState extends BuilderState> = WithoutMethods<
	TState,
	"static"
>;

// Middleware before validation would otherwise be typed with context that
// `.use()` injects later.
type AfterUse<TState extends BuilderState> = WithoutMethods<
	TState,
	"static" | "useBeforeValidation"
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

export const appendMiddleware = (
	state: ServerRouteBuilderState,
	phase: "beforeValidation" | "middleware",
	middleware: (request: never) => unknown,
): ServerRouteBuilderState => ({
	...state,
	[phase]: [...(state[phase] ?? []), middleware as RuntimeRouteHandler],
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

	/** Completes the route with a response that never changes, validated once at startup. The route can't have request input or middleware. @see {@link https://better-rest.dev/docs/route-builder#static-responses} */
	static<const TResult extends AllowedHandlerResult<HandlerRoute<TState>>>(
		this: AvailableCheck<TState, "static"> & this,
		value: TResult & ValidStaticResult<HandlerRoute<TState>, TResult>,
	): HandledRoute<HandlerRoute<TState>, TInitial, TContext, TResult> {
		return this.clone({
			...defaultRouteState(this["~betterrest"]),
			handler: () => value,
			static: true,
		});
	}

	/** Adds middleware that runs before the request's input is read and validated, wherever the schemas are defined. It receives no input. Add it before `.use()`. @see {@link https://better-rest.dev/docs/middleware-and-context#before-validation} */
	useBeforeValidation<TResult extends MaybePromise<MiddlewareResponse>>(
		this: AvailableCheck<TState, "useBeforeValidation"> & this,
		middleware: (
			request: WithoutInput<MiddlewareRequest<HandlerRoute<TState>, TContext>>,
		) => TResult,
	): [TResult] extends [unknown]
		? BuilderFor<
				ServerRouteBuilderKind<
					TInitial,
					ContextAfterInline<TContext, Awaited<TResult>>
				>,
				AfterUseBeforeValidation<TState>
			>
		: never;
	/** Adds middleware defined with `route.middleware()` before validation. It can't read input. @see {@link https://better-rest.dev/docs/middleware-and-context#reuse-middleware} */
	useBeforeValidation<TMiddleware extends AnyReusableMiddleware>(
		this: AvailableCheck<TState, "useBeforeValidation"> & this,
		middleware: TMiddleware &
			NoInfer<
				(
					request: WithUnknownInput<
						MiddlewareRequest<
							HandlerRoute<TState>,
							ContextAfterReusable<TContext, TMiddleware>
						>
					>,
				) => unknown
			>,
	): [TMiddleware] extends [unknown]
		? BuilderFor<
				ServerRouteBuilderKind<
					InitialAfterReusable<TInitial, TContext, TMiddleware>,
					ContextAfterReusable<TContext, TMiddleware>
				>,
				AfterUseBeforeValidation<TState>
			>
		: never;
	useBeforeValidation(middleware: (request: never) => unknown): never {
		return this.clone(
			appendMiddleware(this["~betterrest"], "beforeValidation", middleware),
		);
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
					ContextAfterInline<TContext, Awaited<TResult>>
				>,
				AfterUse<TState>
			>
		: never;
	/** Adds middleware defined with `route.middleware()`. The server must provide the context that it reads and the route lacks. @see {@link https://better-rest.dev/docs/middleware-and-context#reuse-middleware} */
	use<TMiddleware extends AnyReusableMiddleware>(
		middleware: TMiddleware &
			NoInfer<
				(
					request: MiddlewareRequest<
						HandlerRoute<TState>,
						ContextAfterReusable<TContext, TMiddleware>
					>,
				) => unknown
			>,
	): [TMiddleware] extends [unknown]
		? BuilderFor<
				ServerRouteBuilderKind<
					InitialAfterReusable<TInitial, TContext, TMiddleware>,
					ContextAfterReusable<TContext, TMiddleware>
				>,
				AfterUse<TState>
			>
		: never;
	use(middleware: (request: never) => unknown): never {
		return this.clone(
			appendMiddleware(this["~betterrest"], "middleware", middleware),
		);
	}

	/** Defines middleware once to add to many routes, typed by what this builder declares. @see {@link https://better-rest.dev/docs/middleware-and-context#reuse-middleware} */
	middleware<
		TRequest extends RequestFields = EmptyObject,
		TResult extends MaybePromise<MiddlewareResponse> =
			MaybePromise<MiddlewareResponse>,
	>(
		callback: (
			request: ReusableMiddlewareRequest<
				ReusableRequestFor<TState, TRequest>,
				TContext,
				TState["metaShape"]
			>,
		) => TResult,
	): ReusableMiddleware<
		ReusableRequestFor<TState, TRequest>,
		TContext,
		TResult,
		TState["metaShape"]
	> {
		// The type-only fields of `~betterrest` have no runtime values.
		const middleware = (request: never) => callback(request);
		return Object.assign(middleware, { "~betterrest": {} }) as never;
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
