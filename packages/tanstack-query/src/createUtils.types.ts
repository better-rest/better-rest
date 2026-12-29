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

type ClientRoute = (...args: never[]) => Promise<unknown>;

/** A client created with `createClient()`. */
export type TanstackQueryClient =
	| ClientRoute
	| { readonly [key: string]: TanstackQueryClient };

type RouteInput<F extends ClientRoute> = Parameters<F>[0];

// `fetchOptions` are not part of query keys or mutation variables.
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

// Queries pass their own abort signal.
type QueryFetchOptions = Omit<FetchOptions, "signal">;

type WithFetchOptions<T, TFetchOptions> = T & { fetchOptions?: TFetchOptions };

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
// as suspense hooks require. In older TanStack Query versions, the type of
// `persister` can keep `fetchQuery()` from accepting the options.
type QueryOptionsResultFor<
	F extends ClientRoute,
	TData = RouteDataFor<F>,
	TQueryFn = unknown,
> = F extends ClientRoute
	? Omit<
			QueryObserverOptions<RouteDataFor<F>, RouteErrorFor<F>, TData>,
			"persister"
		> & {
			queryKey: DataTag<QueryKey, RouteDataFor<F>, RouteErrorFor<F>>;
			queryFn: TQueryFn;
		}
	: never;

type MutationOptionsFor<
	F extends ClientRoute,
	TOnMutateResult,
> = WithFetchOptions<
	Omit<
		MutationOptions<
			RouteDataFor<F>,
			RouteErrorFor<F>,
			RouteRequestValue<F>,
			TOnMutateResult
		>,
		"mutationFn"
	>,
	FetchOptions
>;

type MutationOptionsResultFor<
	F extends ClientRoute,
	TOnMutateResult,
> = F extends ClientRoute
	? MutationOptions<
			RouteDataFor<F>,
			RouteErrorFor<F>,
			RouteRequestValue<F>,
			TOnMutateResult
		> & {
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

type MutationOptionsArgs<
	F extends ClientRoute,
	TOnMutateResult,
> = OptionsArgument<MutationOptionsFor<F, TOnMutateResult>>;

/** The TanStack Query options and keys of one client route. */
export type TanstackQueryRouteValue<F extends ClientRoute> = {
	fetch: (...args: Parameters<F>) => ReturnType<F>;
	mutationOptions: <TOnMutateResult = unknown>(
		...args: MutationOptionsArgs<F, TOnMutateResult>
	) => MutationOptionsResultFor<F, TOnMutateResult>;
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
	/** Matches every query of the route, of every kind. */
	key: () => QueryKey;
	mutationKey: () => MutationKey;
	queryKey: (...args: QueryKeyArgs<F>) => RouteQueryKeyTag<F, RouteDataFor<F>>;
	/** Takes the request of the initial page. */
	infiniteQueryKey: <TPageParam = unknown>(
		...args: QueryKeyArgs<F>
	) => RouteQueryKeyTag<F, InfiniteQueryDataFor<F, TPageParam>>;
};

type TanstackQueryTreeFor<T> = {
	[K in keyof T]: TanstackQueryUtilsFor<T[K]>;
} & {
	/** Matches every query under this node of the tree. */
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

/** The TanStack Query utils of a client. */
export type TanstackQueryUtilsFor<T> = T extends ClientRoute
	? TanstackQueryRouteValue<T>
	: TanstackQueryTreeFor<T>;
