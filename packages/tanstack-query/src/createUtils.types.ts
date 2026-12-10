import type { FetchOptions } from "@better-rest/core";
import type {
	DataTag,
	InfiniteData,
	InfiniteQueryObserverOptions,
	MutationKey,
	MutationOptions,
	QueryFunction,
	QueryKey,
	QueryObserverOptions,
	SkipToken,
} from "@tanstack/query-core";

/** A route function of a client created with `createClient`. */
type ClientRoute = (...args: never[]) => Promise<unknown>;

/**
 * A client tree created with `createClient`.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/tanstack-query}
 */
export type TanstackQueryClient =
	| ClientRoute
	| { readonly [key: string]: TanstackQueryClient };

// The input of a call, with `undefined` when it may be omitted.
type RouteInput<F extends ClientRoute> = Parameters<F>[0];

// The request of a call: its input without `fetchOptions`, which are not part
// of query keys or mutation variables. `undefined` when it may be omitted.
type RouteRequestValue<F extends ClientRoute> =
	RouteInput<F> extends infer TInput
		? TInput extends object
			? // Mapping over keys inferred as `keyof TInput` keeps optional fields optional.
				Exclude<keyof TInput, "fetchOptions"> extends infer TKeys extends
					keyof TInput
				? { [TKey in TKeys]: TInput[TKey] }
				: never
			: TInput
		: never;

// The request without `undefined`, or `never` for routes without request input.
type DefinedRequest<F extends ClientRoute> = Exclude<
	RouteRequestValue<F>,
	undefined
>;

// Client calls resolve with a response, never a promise, so the data is read
// from the returned promise without `Awaited`.
type RouteDataFor<F extends ClientRoute> = F extends (
	...args: never
) => Promise<infer TData>
	? TData
	: never;

// The conditional keeps editors from displaying this alias instead of the resolved union.
type RouteErrorFor<F extends ClientRoute> = F extends (...args: never) => {
	readonly "~error"?: infer TError;
}
	? Exclude<TError, undefined> | Error
	: Error;

type InfiniteQueryDataFor<
	F extends ClientRoute,
	TPageParam = unknown,
> = InfiniteData<RouteDataFor<F>, TPageParam>;

// The fetch options of a call, the same for every route. Queries pass their
// own abort signal.
type QueryFetchOptions = Omit<FetchOptions, "signal">;

type WithFetchOptions<T, TFetchOptions> = T & { fetchOptions?: TFetchOptions };

// `TRequest` is the request, or the function that returns it for a page.
// `TSkip` is `never` for options that always run their query.
type RequestOption<F extends ClientRoute, TRequest, TSkip = SkipToken> =
	undefined extends RouteRequestValue<F>
		? { request?: TRequest | TSkip }
		: { request: TRequest | TSkip };

type QueryOptionsFor<
	F extends ClientRoute,
	TData = RouteDataFor<F>,
	TSkip = SkipToken,
> = WithFetchOptions<
	Omit<
		QueryObserverOptions<RouteDataFor<F>, RouteErrorFor<F>, TData>,
		"queryKey" | "queryFn"
	> & {
		queryKey?: QueryKey;
	} & RequestOption<F, DefinedRequest<F>, TSkip>,
	QueryFetchOptions
>;

// The `F extends ClientRoute` conditionals of the result types keep editors
// from displaying the alias instead of the TanStack Query options it resolves to.
// `TQueryFn` is a query function for options that always run their query,
// as suspense hooks require.
type QueryOptionsResultFor<
	F extends ClientRoute,
	TData = RouteDataFor<F>,
	TQueryFn = unknown,
> = F extends ClientRoute
	? QueryObserverOptions<RouteDataFor<F>, RouteErrorFor<F>, TData> & {
			queryKey: DataTag<QueryKey, RouteDataFor<F>, RouteErrorFor<F>>;
			queryFn: TQueryFn;
		}
	: never;

type MutationOptionsFor<F extends ClientRoute> = WithFetchOptions<
	Omit<
		MutationOptions<RouteDataFor<F>, RouteErrorFor<F>, RouteRequestValue<F>>,
		"mutationFn"
	>,
	FetchOptions
>;

type MutationOptionsResultFor<F extends ClientRoute> = F extends ClientRoute
	? MutationOptions<RouteDataFor<F>, RouteErrorFor<F>, RouteRequestValue<F>> & {
			mutationKey: MutationKey;
		}
	: never;

type InfiniteQueryOptionsFor<
	F extends ClientRoute,
	TInitialPageParam,
	TPageParam,
	TData = InfiniteQueryDataFor<F, TPageParam>,
	TSkip = SkipToken,
> = WithFetchOptions<
	Omit<
		InfiniteQueryObserverOptions<
			RouteDataFor<F>,
			RouteErrorFor<F>,
			TData,
			QueryKey,
			NoInfer<TPageParam>
		>,
		"initialPageParam" | "queryFn" | "queryKey"
	> & {
		initialPageParam: TInitialPageParam;
		queryKey?: QueryKey;
	} & RequestOption<
			F,
			[DefinedRequest<F>] extends [never]
				? never
				: (pageParam: TPageParam) => DefinedRequest<F>,
			TSkip
		> &
		([TInitialPageParam] extends [TPageParam] ? unknown : never),
	QueryFetchOptions
>;

type InfiniteQueryOptionsResultFor<
	F extends ClientRoute,
	TPageParam,
	TData = InfiniteQueryDataFor<F, TPageParam>,
	TQueryFn = unknown,
> = F extends ClientRoute
	? InfiniteQueryObserverOptions<
			RouteDataFor<F>,
			RouteErrorFor<F>,
			TData,
			QueryKey,
			TPageParam
		> & {
			queryKey: DataTag<
				QueryKey,
				InfiniteQueryDataFor<F, TPageParam>,
				RouteErrorFor<F>
			>;
			queryFn: TQueryFn;
		}
	: never;

type OptionsArgument<TOptions> =
	Record<never, never> extends TOptions
		? [options?: TOptions]
		: [options: TOptions];

type UseQueryArgs<
	F extends ClientRoute,
	TData = RouteDataFor<F>,
> = OptionsArgument<QueryOptionsFor<F, TData>>;

// Without a request, a key is a prefix matching every query of its kind.
type QueryKeyArgs<F extends ClientRoute> = [DefinedRequest<F>] extends [never]
	? []
	: [request?: DefinedRequest<F>];

type RouteQueryKeyTag<F extends ClientRoute, TData> = DataTag<
	QueryKey,
	TData,
	RouteErrorFor<F>
>;

// The first signature, without `skipToken`, types options for suspense hooks.
type RouteQueryOptionsMethod<F extends ClientRoute> = {
	<TData = RouteDataFor<F>>(
		...args: OptionsArgument<QueryOptionsFor<F, TData, never>>
	): QueryOptionsResultFor<F, TData, QueryFunction<RouteDataFor<F>>>;
	<TData = RouteDataFor<F>>(
		...args: UseQueryArgs<F, TData>
	): QueryOptionsResultFor<F, TData>;
};

type MutationOptionsArgs<F extends ClientRoute> = OptionsArgument<
	MutationOptionsFor<F>
>;

/**
 * The TanStack Query option and key utils of one client route.
 */
export type TanstackQueryRouteValue<F extends ClientRoute> = {
	fetch: (...args: Parameters<F>) => ReturnType<F>;
	mutationOptions: (
		...args: MutationOptionsArgs<F>
	) => MutationOptionsResultFor<F>;
	queryOptions: RouteQueryOptionsMethod<F>;
	infiniteQueryOptions: {
		<
			TInitialPageParam,
			TPageParam = TInitialPageParam,
			TData = InfiniteQueryDataFor<F, TPageParam>,
		>(
			options: InfiniteQueryOptionsFor<
				F,
				TInitialPageParam,
				TPageParam,
				TData,
				never
			>,
		): InfiniteQueryOptionsResultFor<
			F,
			TPageParam,
			TData,
			QueryFunction<RouteDataFor<F>, QueryKey, TPageParam>
		>;
		<
			TInitialPageParam,
			TPageParam = TInitialPageParam,
			TData = InfiniteQueryDataFor<F, TPageParam>,
		>(
			options: InfiniteQueryOptionsFor<F, TInitialPageParam, TPageParam, TData>,
		): InfiniteQueryOptionsResultFor<F, TPageParam, TData>;
	};
	// The key that matches every query of the route, of every kind.
	key: () => QueryKey;
	mutationKey: () => MutationKey;
	queryKey: (...args: QueryKeyArgs<F>) => RouteQueryKeyTag<F, RouteDataFor<F>>;
	// The request is the one of the initial page.
	infiniteQueryKey: <TPageParam = unknown>(
		...args: QueryKeyArgs<F>
	) => RouteQueryKeyTag<F, InfiniteQueryDataFor<F, TPageParam>>;
};

type TanstackQueryTreeFor<T> = {
	[K in keyof T]: TanstackQueryUtilsFor<T[K]>;
} & {
	/** The key that matches every query of the routes in this tree. */
	key: () => QueryKey;
};

// Each tree has its own `key()`, so the client tree can't use it as a key.
export type ReservedKeyCheck<T> = T extends ClientRoute
	? unknown
	: ("key" extends keyof T
			? {
					key: {
						"~error": "`key` is reserved for the key() of each util tree. Rename the route or group.";
					};
				}
			: unknown) & { [K in keyof T]: ReservedKeyCheck<T[K]> };

/**
 * Infers the TanStack Query utils for a client.
 *
 * @remarks The utils have the same shape as the client. Each route has query
 * and mutation options and keys.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/tanstack-query}
 */
export type TanstackQueryUtilsFor<T> = T extends ClientRoute
	? TanstackQueryRouteValue<T>
	: TanstackQueryTreeFor<T>;
