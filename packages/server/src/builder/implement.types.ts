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
	RequestFields,
	ReusableMiddlewareRequest,
} from "./routeBuilder.types.ts";
import type { ExtendContext } from "./context.ts";

type ContractRoute = { readonly "~betterrest": RouteDefinition };

// The root of an implementer tree has `use()` and `$context()`, so the
// contract's top-level keys can't use them.
export type ReservedImplementerKeyCheck<TContract> =
	TContract extends ContractRoute
		? unknown
		: {
				[TKey in Extract<keyof TContract, "use" | "$context">]: {
					"~error": "`use` and `$context` are reserved for the implementer's methods. Rename the top-level route or group.";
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

type MissingResponse = {
	handler(handler: {
		"~error": "Contract routes define their responses. Add .response() to the contract route.";
	}): never;
};

/** A contract route to implement with a handler, middleware and context. */
export type ContractImplementerLeaf<
	TContract extends ContractRoute,
	TInitial extends object,
	TContext extends object = TInitial,
	TStatic extends boolean = true,
> = {
	readonly "~betterrest": TContract["~betterrest"] &
		ContextFields<TInitial, TContext>;
} & (HasResponse<TContract["~betterrest"]> extends true
	? HandlerMethodFor<TContract["~betterrest"], TInitial, TContext> &
			(TStatic extends true
				? IsStaticRoute<TContract["~betterrest"]> extends true
					? StaticMethodFor<TContract["~betterrest"], TInitial, TContext>
					: EmptyObject
				: EmptyObject)
	: MissingResponse) & {
		/** Declares initial context the server provides. @see {@link https://better-rest.dev/docs/middleware-and-context#context} */
		$context<TValues extends object>(): ContractImplementerLeaf<
			TContract,
			ExtendContext<TInitial, TValues>,
			ExtendContext<TContext, TValues>,
			TStatic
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
			false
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
			false
		>;
	};

/** A route or subtree of a contract implementer. */
export type ContractImplementerNode<
	TContract extends Contract,
	TInitial extends object,
	TContext extends object = TInitial,
	TStatic extends boolean = true,
> = TContract extends ContractRoute
	? ContractImplementerLeaf<TContract, TInitial, TContext, TStatic>
	: {
			readonly [TKey in keyof TContract]: ContractImplementerNode<
				Extract<TContract[TKey], Contract>,
				TInitial,
				TContext,
				TStatic
			>;
		};

type ContractMetaShape<TContract> = TContract extends ContractRoute
	? MetaShapeOf<TContract["~betterrest"]>
	: {
			[TKey in keyof TContract]: ContractMetaShape<TContract[TKey]>;
		}[keyof TContract];

/** The `$context()` and `use()` methods of a contract implementer tree. */
export type ImplementerRootMethods<
	TContract extends Contract,
	TInitial extends object,
	TContext extends object = TInitial,
	TMetaShape extends object = ContractMetaShape<TContract>,
	TStatic extends boolean = true,
> = {
	/** Declares initial context the server provides for every route in this tree. @see {@link https://better-rest.dev/docs/middleware-and-context#context} */
	$context<TValues extends object>(): ContractImplementerRoot<
		TContract,
		ExtendContext<TInitial, TValues>,
		ExtendContext<TContext, TValues>,
		TStatic
	>;
	/** Applies middleware to each route in this implementation tree. @see {@link https://better-rest.dev/docs/middleware-and-context} */
	use<TResult extends MaybePromise<MiddlewareResponse>>(
		middleware: (
			request: ReusableMiddlewareRequest<RequestFields, TContext, TMetaShape>,
		) => TResult,
	): ContractImplementerRoot<
		TContract,
		TInitial,
		ContextAfterInline<TContext, Awaited<TResult>>,
		false
	>;
	/** Applies middleware defined with `route.middleware()` to each route in this implementation tree. @see {@link https://better-rest.dev/docs/middleware-and-context#reuse-middleware} */
	use<TMiddleware extends AnyReusableMiddleware>(
		middleware: TMiddleware &
			NoInfer<
				(
					request: ReusableMiddlewareRequest<
						RequestFields,
						ContextAfterReusable<TContext, TMiddleware>,
						TMetaShape
					>,
				) => unknown
			>,
	): ContractImplementerRoot<
		TContract,
		InitialAfterReusable<TInitial, TContext, TMiddleware>,
		ContextAfterReusable<TContext, TMiddleware>,
		false
	>;
};

/** The root of a contract implementer. */
export type ContractImplementerRoot<
	TContract extends Contract,
	TInitial extends object,
	TContext extends object = TInitial,
	TStatic extends boolean = true,
> = TContract extends ContractRoute
	? ContractImplementerNode<TContract, TInitial, TContext, TStatic>
	: {
			readonly [
				TKey in Exclude<keyof TContract, "use" | "$context">
			]: ContractImplementerNode<
				Extract<TContract[TKey], Contract>,
				TInitial,
				TContext,
				TStatic
			>;
		} & ImplementerRootMethods<
			TContract,
			TInitial,
			TContext,
			ContractMetaShape<TContract>,
			TStatic
		>;

/** The routes of a contract, to implement with handlers. */
export type ContractImplementer<
	TContract extends Contract,
	TInitial extends object = EmptyObject,
	TContext extends object = TInitial,
> = ContractImplementerRoot<TContract, TInitial, TContext>;
