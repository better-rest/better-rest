import type { Contract, RouteDefinition } from "@better-rest/core/contract";
import type { EmptyObject, MaybePromise } from "@better-rest/core/utils";
import type { HandlerMethodFor, StaticMethodFor } from "./routeBuilder.ts";
import type {
	AnyReusableMiddleware,
	ContextAfterInline,
	ContextAfterReusable,
	ContextFields,
	InitialAfterReusable,
	IsStaticRoute,
	MetaShapeOf,
	MiddlewareRequest,
	MiddlewareResponse,
	ReusableMiddlewareRequest,
	WithoutInput,
	WithUnknownInput,
} from "./routeBuilder.types.ts";
import type { ExtendContext } from "./context.ts";

type ContractRoute = { readonly "~betterrest": RouteDefinition };

type ReservedKey = "use" | "useBeforeValidation" | "$context";

// The root of an implementer tree has these methods, so the contract's top-level
// keys can't use them.
export type ReservedImplementerKeyCheck<TContract> =
	TContract extends ContractRoute
		? unknown
		: {
				[TKey in Extract<keyof TContract, ReservedKey>]: {
					"~error": "`use`, `useBeforeValidation` and `$context` are reserved for the implementer's methods. Rename the top-level route or group.";
				};
			};

// A contract is what clients rely on, so its routes define their responses
// instead of inferring them from the handler.
type HasResponse<TRoute extends RouteDefinition> = [
	keyof TRoute["responses"],
] extends [never]
	? TRoute extends { raw: object }
		? true
		: false
	: true;

// The middleware added so far. It runs in this order, so a stage has only the
// methods of the later ones.
type MiddlewareStage = "none" | "beforeValidation" | "afterValidation";

type MissingResponse = {
	handler(handler: {
		"~error": "Contract routes define their responses. Add .response() to the contract route.";
	}): never;
};

/** The `useBeforeValidation()` method of a contract route, until it has `use()` middleware. */
export type ImplementerLeafBeforeValidation<
	TContract extends ContractRoute,
	TInitial extends object,
	TContext extends object,
> = {
	/** Wraps this contract leaf with middleware that runs before validation. @see {@link https://better-rest.dev/docs/middleware-and-context#before-validation} */
	useBeforeValidation<TResult extends MaybePromise<MiddlewareResponse>>(
		middleware: (
			request: WithoutInput<
				MiddlewareRequest<TContract["~betterrest"], TContext>
			>,
		) => TResult,
	): ContractImplementerLeaf<
		TContract,
		TInitial,
		ContextAfterInline<TContext, Awaited<TResult>>,
		"beforeValidation"
	>;
	/** Wraps this contract leaf with middleware defined with `route.middleware()`, before validation. @see {@link https://better-rest.dev/docs/middleware-and-context#reuse-middleware} */
	useBeforeValidation<TMiddleware extends AnyReusableMiddleware>(
		middleware: TMiddleware &
			NoInfer<
				(
					request: WithUnknownInput<
						MiddlewareRequest<
							TContract["~betterrest"],
							ContextAfterReusable<TContext, TMiddleware>
						>
					>,
				) => unknown
			>,
	): ContractImplementerLeaf<
		TContract,
		InitialAfterReusable<TInitial, TContext, TMiddleware>,
		ContextAfterReusable<TContext, TMiddleware>,
		"beforeValidation"
	>;
};

/** A contract route to implement with a handler, middleware and context. */
export type ContractImplementerLeaf<
	TContract extends ContractRoute,
	TInitial extends object,
	TContext extends object = TInitial,
	TStage extends MiddlewareStage = "none",
> = {
	readonly "~betterrest": TContract["~betterrest"] &
		ContextFields<TInitial, TContext>;
} & (HasResponse<TContract["~betterrest"]> extends true
	? HandlerMethodFor<TContract["~betterrest"], TInitial, TContext> &
			(TStage extends "none"
				? IsStaticRoute<TContract["~betterrest"]> extends true
					? StaticMethodFor<TContract["~betterrest"], TInitial, TContext>
					: EmptyObject
				: EmptyObject)
	: MissingResponse) &
	(TStage extends "afterValidation"
		? EmptyObject
		: ImplementerLeafBeforeValidation<TContract, TInitial, TContext>) & {
		/** Declares initial context the server provides. @see {@link https://better-rest.dev/docs/middleware-and-context#context} */
		$context<TValues extends object>(): ContractImplementerLeaf<
			TContract,
			ExtendContext<TInitial, TValues>,
			ExtendContext<TContext, TValues>,
			TStage
		>;
		/** Wraps this contract leaf with middleware. @see {@link https://better-rest.dev/docs/middleware-and-context} */
		use<TResult extends MaybePromise<MiddlewareResponse>>(
			middleware: (
				request: MiddlewareRequest<TContract["~betterrest"], TContext>,
			) => TResult,
		): ContractImplementerLeaf<
			TContract,
			TInitial,
			ContextAfterInline<TContext, Awaited<TResult>>,
			"afterValidation"
		>;
		/** Wraps this contract leaf with middleware defined with `route.middleware()`. @see {@link https://better-rest.dev/docs/middleware-and-context#reuse-middleware} */
		use<TMiddleware extends AnyReusableMiddleware>(
			middleware: TMiddleware &
				NoInfer<
					(
						request: MiddlewareRequest<
							TContract["~betterrest"],
							ContextAfterReusable<TContext, TMiddleware>
						>,
					) => unknown
				>,
		): ContractImplementerLeaf<
			TContract,
			InitialAfterReusable<TInitial, TContext, TMiddleware>,
			ContextAfterReusable<TContext, TMiddleware>,
			"afterValidation"
		>;
	};

/** A route or subtree of a contract implementer. */
export type ContractImplementerNode<
	TContract extends Contract,
	TInitial extends object,
	TContext extends object = TInitial,
	TStage extends MiddlewareStage = "none",
> = TContract extends ContractRoute
	? ContractImplementerLeaf<TContract, TInitial, TContext, TStage>
	: {
			readonly [TKey in keyof TContract]: ContractImplementerNode<
				Extract<TContract[TKey], Contract>,
				TInitial,
				TContext,
				TStage
			>;
		};

type ContractMetaShape<TContract> = TContract extends ContractRoute
	? MetaShapeOf<TContract["~betterrest"]>
	: {
			[TKey in keyof TContract]: ContractMetaShape<TContract[TKey]>;
		}[keyof TContract];

/** The `useBeforeValidation()` method of a contract implementer tree, until it has `use()` middleware. */
export type ImplementerRootBeforeValidation<
	TContract extends Contract,
	TInitial extends object,
	TContext extends object,
	TMetaShape extends object,
> = {
	/** Applies middleware that runs before validation to each route in this implementation tree. @see {@link https://better-rest.dev/docs/middleware-and-context#before-validation} */
	useBeforeValidation<TResult extends MaybePromise<MiddlewareResponse>>(
		middleware: (
			request: WithoutInput<
				ReusableMiddlewareRequest<EmptyObject, TContext, TMetaShape>
			>,
		) => TResult,
	): ContractImplementerRoot<
		TContract,
		TInitial,
		ContextAfterInline<TContext, Awaited<TResult>>,
		"beforeValidation"
	>;
	/** Applies middleware defined with `route.middleware()` to each route in this implementation tree, before validation. @see {@link https://better-rest.dev/docs/middleware-and-context#reuse-middleware} */
	useBeforeValidation<TMiddleware extends AnyReusableMiddleware>(
		middleware: TMiddleware &
			NoInfer<
				(
					request: ReusableMiddlewareRequest<
						EmptyObject,
						ContextAfterReusable<TContext, TMiddleware>,
						TMetaShape
					>,
				) => unknown
			>,
	): ContractImplementerRoot<
		TContract,
		InitialAfterReusable<TInitial, TContext, TMiddleware>,
		ContextAfterReusable<TContext, TMiddleware>,
		"beforeValidation"
	>;
};

/** The `$context()` and `use()` methods of a contract implementer tree. */
export type ImplementerRootMethods<
	TContract extends Contract,
	TInitial extends object,
	TContext extends object = TInitial,
	TMetaShape extends object = ContractMetaShape<TContract>,
	TStage extends MiddlewareStage = "none",
> = {
	/** Declares initial context the server provides for every route in this tree. @see {@link https://better-rest.dev/docs/middleware-and-context#context} */
	$context<TValues extends object>(): ContractImplementerRoot<
		TContract,
		ExtendContext<TInitial, TValues>,
		ExtendContext<TContext, TValues>,
		TStage
	>;
	/** Applies middleware to each route in this implementation tree. @see {@link https://better-rest.dev/docs/middleware-and-context} */
	use<TResult extends MaybePromise<MiddlewareResponse>>(
		middleware: (
			request: ReusableMiddlewareRequest<EmptyObject, TContext, TMetaShape>,
		) => TResult,
	): ContractImplementerRoot<
		TContract,
		TInitial,
		ContextAfterInline<TContext, Awaited<TResult>>,
		"afterValidation"
	>;
	/** Applies middleware defined with `route.middleware()` to each route in this implementation tree. @see {@link https://better-rest.dev/docs/middleware-and-context#reuse-middleware} */
	use<TMiddleware extends AnyReusableMiddleware>(
		middleware: TMiddleware &
			NoInfer<
				(
					request: ReusableMiddlewareRequest<
						EmptyObject,
						ContextAfterReusable<TContext, TMiddleware>,
						TMetaShape
					>,
				) => unknown
			>,
	): ContractImplementerRoot<
		TContract,
		InitialAfterReusable<TInitial, TContext, TMiddleware>,
		ContextAfterReusable<TContext, TMiddleware>,
		"afterValidation"
	>;
};

/** The root of a contract implementer. */
export type ContractImplementerRoot<
	TContract extends Contract,
	TInitial extends object,
	TContext extends object = TInitial,
	TStage extends MiddlewareStage = "none",
> = TContract extends ContractRoute
	? ContractImplementerNode<TContract, TInitial, TContext, TStage>
	: {
			readonly [
				TKey in Exclude<keyof TContract, ReservedKey>
			]: ContractImplementerNode<
				Extract<TContract[TKey], Contract>,
				TInitial,
				TContext,
				TStage
			>;
		} & ImplementerRootMethods<
			TContract,
			TInitial,
			TContext,
			ContractMetaShape<TContract>,
			TStage
		> &
			(TStage extends "afterValidation"
				? EmptyObject
				: ImplementerRootBeforeValidation<
						TContract,
						TInitial,
						TContext,
						ContractMetaShape<TContract>
					>);

/** The routes of a contract, to implement with handlers. */
export type ContractImplementer<
	TContract extends Contract,
	TInitial extends object = EmptyObject,
	TContext extends object = TInitial,
> = ContractImplementerRoot<TContract, TInitial, TContext>;
