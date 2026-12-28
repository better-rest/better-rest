import type { Contract, RouteDefinition } from "@better-rest/core/contract";
import type { EmptyObject, MaybePromise } from "@better-rest/core/utils";
import type { HandlerMethodFor } from "./routeBuilder.ts";
import type {
	ContextAfterGuard,
	ContextAfterMiddleware,
	ContextFields,
	GuardRequest,
	GuardResult,
	MetaShapeOf,
	MiddlewareRequest,
	MiddlewareResponse,
	DefinedGuardRequest,
	DefinedMiddlewareRequest,
	RouteHandler,
} from "./routeBuilder.types.ts";
import type { ExtendContext } from "./context.ts";

type ContractRoute = { readonly "~betterrest": RouteDefinition };

// A contract is what clients rely on, so its routes define their responses
// instead of inferring them from the handler.
type HasResponse<TRoute extends RouteDefinition> = [
	keyof TRoute["responses"],
] extends [never]
	? TRoute extends { raw: object }
		? true
		: false
	: true;

type MissingResponseError = {
	"~error": "Contract routes define their responses. Add .response() to the contract route.";
};

type MissingResponse = {
	handler(handler: MissingResponseError): never;
};

/** The `guard()` method of a contract route, until it has `use()` middleware. */
export type ImplementerLeafGuard<
	TContract extends ContractRoute,
	TInitial extends object,
	TContext extends object,
> = {
	/** Adds a guard to this contract leaf, which runs before the request's input is read. @see {@link https://better-rest.dev/docs/middleware-and-context#guards} */
	guard<TResult extends MaybePromise<GuardResult>>(
		guard: (
			request: GuardRequest<TContract["~betterrest"], TContext>,
		) => TResult,
	): ContractImplementerLeaf<
		TContract,
		TInitial,
		ContextAfterGuard<TContext, Awaited<TResult>>
	>;
};

/** A contract route to implement with a handler, middleware and context. */
export type ContractImplementerLeaf<
	TContract extends ContractRoute,
	TInitial extends object,
	TContext extends object = TInitial,
	TUsed extends boolean = false,
> = {
	readonly "~betterrest": TContract["~betterrest"] &
		ContextFields<TInitial, TContext>;
} & (HasResponse<TContract["~betterrest"]> extends true
	? HandlerMethodFor<TContract["~betterrest"], TInitial, TContext>
	: MissingResponse) &
	(TUsed extends true
		? EmptyObject
		: ImplementerLeafGuard<TContract, TInitial, TContext>) & {
		/** Declares initial context the server provides. @see {@link https://better-rest.dev/docs/middleware-and-context#context} */
		$context<TValues extends object>(): ContractImplementerLeaf<
			TContract,
			ExtendContext<TInitial, TValues>,
			ExtendContext<TContext, TValues>,
			TUsed
		>;
		/** Wraps this contract leaf with middleware. @see {@link https://better-rest.dev/docs/middleware-and-context} */
		use<TResult extends MaybePromise<MiddlewareResponse>>(
			middleware: (
				request: MiddlewareRequest<TContract["~betterrest"], TContext>,
			) => TResult,
		): ContractImplementerLeaf<
			TContract,
			TInitial,
			ContextAfterMiddleware<TContext, Awaited<TResult>>,
			true
		>;
	};

/** A route or subtree of a contract implementer. */
export type ContractImplementerNode<
	TContract extends Contract,
	TInitial extends object,
	TContext extends object = TInitial,
	TUsed extends boolean = false,
> = TContract extends ContractRoute
	? ContractImplementerLeaf<TContract, TInitial, TContext, TUsed>
	: {
			readonly [TKey in keyof TContract]: ContractImplementerNode<
				Extract<TContract[TKey], Contract>,
				TInitial,
				TContext,
				TUsed
			>;
		};

type ContractMetaShape<TContract> = TContract extends ContractRoute
	? MetaShapeOf<TContract["~betterrest"]>
	: {
			[TKey in keyof TContract]: ContractMetaShape<TContract[TKey]>;
		}[keyof TContract];

// A union, whose keys are the errors that every route defines.
type ContractErrors<TContract> = TContract extends ContractRoute
	? TContract["~betterrest"] extends { errors: infer TErrors }
		? TErrors
		: EmptyObject
	: {
			[TKey in keyof TContract]: ContractErrors<TContract[TKey]>;
		}[keyof TContract];

// A step for the whole tree can throw only what each of its routes defines. The
// requests that have it use `NoInfer`, or inferring the callback's result would
// also walk the types of every error.
type SharedErrors<TContract> = {
	errors: Pick<ContractErrors<TContract>, keyof ContractErrors<TContract>>;
};

/** The `guard()` method of a contract implementer tree, until it has `use()` middleware. */
export type ImplementerRootGuard<
	TContract extends Contract,
	TInitial extends object,
	TContext extends object,
> = {
	/** Adds a guard to each route in this implementation tree, which runs before the request's input is read. @see {@link https://better-rest.dev/docs/middleware-and-context#guards} */
	guard<TResult extends MaybePromise<GuardResult>>(
		guard: (
			request: NoInfer<
				DefinedGuardRequest<
					SharedErrors<TContract>,
					TContext,
					ContractMetaShape<TContract>
				>
			>,
		) => TResult,
	): ContractImplementerRoot<
		TContract,
		TInitial,
		ContextAfterGuard<TContext, Awaited<TResult>>
	>;
};

/** The `$context()` and `use()` methods of a contract implementer tree. */
export type ImplementerRootMethods<
	TContract extends Contract,
	TInitial extends object,
	TContext extends object = TInitial,
	TUsed extends boolean = false,
> = {
	/** Declares initial context the server provides for every route in this tree. @see {@link https://better-rest.dev/docs/middleware-and-context#context} */
	$context<TValues extends object>(): ContractImplementerRoot<
		TContract,
		ExtendContext<TInitial, TValues>,
		ExtendContext<TContext, TValues>,
		TUsed
	>;
	/** Applies middleware to each route in this implementation tree. @see {@link https://better-rest.dev/docs/middleware-and-context} */
	use<TResult extends MaybePromise<MiddlewareResponse>>(
		middleware: (
			request: NoInfer<
				DefinedMiddlewareRequest<
					SharedErrors<TContract>,
					TContext,
					ContractMetaShape<TContract>
				>
			>,
		) => TResult,
	): ContractImplementerRoot<
		TContract,
		TInitial,
		ContextAfterMiddleware<TContext, Awaited<TResult>>,
		true
	>;
};

type FinishedRoute<TRoute extends RouteDefinition = RouteDefinition> = {
	readonly "~betterrest": TRoute & { readonly handler: unknown };
};

type FinishedRoutes =
	| FinishedRoute
	| { readonly [key: string]: FinishedRoutes };

/** What `router()` takes for a contract: a handler or a finished route for each of its routes. */
export type ContractHandlers<
	TContract,
	TContext extends object,
> = TContract extends ContractRoute
	? | (HasResponse<TContract["~betterrest"]> extends true
				? RouteHandler<TContract["~betterrest"], TContext>
				: MissingResponseError)
		| FinishedRoute<TContract["~betterrest"]>
	: {
			readonly [TKey in keyof TContract]: ContractHandlers<
				TContract[TKey],
				TContext
			>;
		};

// Routes that the contract doesn't have can't be plain handlers, which have no
// method or path.
type ExtraRoutes<TContract, TRoutes> = {
	[TKey in keyof TRoutes]: TKey extends keyof TContract
		? TContract[TKey] extends ContractRoute
			? unknown
			: ExtraRoutes<TContract[TKey], TRoutes[TKey]>
		: FinishedRoutes;
};

/** The routes that `router()` returns, with each handler turned into a route. */
export type ImplementedRoutes<
	TContract,
	TInitial extends object,
	TContext extends object,
	TRoutes,
> = {
	[TKey in keyof TRoutes]: TKey extends keyof TContract
		? TContract[TKey] extends ContractRoute
			? TRoutes[TKey] extends FinishedRoute
				? TRoutes[TKey]
				: ReturnType<
						HandlerMethodFor<
							TContract[TKey]["~betterrest"],
							TInitial,
							TContext
						>["handler"]
					>
			: ImplementedRoutes<TContract[TKey], TInitial, TContext, TRoutes[TKey]>
		: TRoutes[TKey];
};

/** The root of a contract implementer. */
export type ContractImplementerRoot<
	TContract extends Contract,
	TInitial extends object,
	TContext extends object = TInitial,
	TUsed extends boolean = false,
> = TContract extends ContractRoute
	? ContractImplementerLeaf<TContract, TInitial, TContext, TUsed>
	: {
			/** The contract's routes, to add guards, middleware or context to one of them. @see {@link https://better-rest.dev/docs/contract-first#implement-it} */
			readonly routes: ContractImplementerNode<
				TContract,
				TInitial,
				TContext,
				TUsed
			>;
			/** Completes every route of the contract with a handler, or with a finished route. Routes that the contract doesn't have can be added. @see {@link https://better-rest.dev/docs/contract-first#implement-it} */
			router<const TRoutes extends ContractHandlers<TContract, TContext>>(
				routes: TRoutes & ExtraRoutes<TContract, TRoutes>,
			): ImplementedRoutes<TContract, TInitial, TContext, TRoutes>;
		} & ImplementerRootMethods<TContract, TInitial, TContext, TUsed> &
			(TUsed extends true
				? EmptyObject
				: ImplementerRootGuard<TContract, TInitial, TContext>);

/** The routes of a contract, to implement with handlers. */
export type ContractImplementer<
	TContract extends Contract,
	TInitial extends object = EmptyObject,
	TContext extends object = TInitial,
> = ContractImplementerRoot<TContract, TInitial, TContext>;
