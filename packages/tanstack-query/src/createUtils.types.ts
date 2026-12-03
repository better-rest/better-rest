import type { FetchOptions } from "@rest-rpc/core";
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
 * @see {@link https://rest-rpc.vercel.app/docs/client/tanstack-query}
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

type RouteResponseBody<F extends ClientRoute> =
	RouteDataFor<F> extends infer TResponse
		? TResponse extends { body: infer TBody }
			? TBody
			: never
		: never;

type RouteStreamChunk<F extends ClientRoute> = [RouteResponseBody<F>] extends [
	never,
]
	? never
	: RouteResponseBody<F> extends AsyncIterable<infer TChunk>
		? TChunk
		: never;

type StreamedQueryDataFor<F extends ClientRoute> = [
	RouteStreamChunk<F>,
] extends [never]
	? never
	: Array<RouteStreamChunk<F>>;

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

type StreamedQueryRefetchMode = "append" | "reset" | "replace";

type StreamedQueryBaseOptions = {
	refetchMode?: StreamedQueryRefetchMode;
};

type StreamedQuerySimpleOptions<
	F extends ClientRoute,
	TSelectedData,
> = StreamedQueryBaseOptions & {
	reducer?: never;
	initialValue?: never;
	streamFn?: never;
	queryKey?: QueryKey;
} & Omit<
		QueryObserverOptions<
			StreamedQueryDataFor<F>,
			RouteErrorFor<F>,
			TSelectedData,
			StreamedQueryDataFor<F>
		>,
		"queryFn" | "queryKey"
	>;

type StreamedQueryReducedOptions<
	F extends ClientRoute,
	TData,
	TSelectedData,
> = StreamedQueryBaseOptions & {
	reducer: (acc: TData, chunk: RouteStreamChunk<F>) => TData;
	initialValue: TData;
	streamFn?: never;
	queryKey?: QueryKey;
} & Omit<
		QueryObserverOptions<TData, RouteErrorFor<F>, TSelectedData, TData>,
		"queryFn" | "queryKey"
	>;

type StreamedQueryOptionsResultFor<
	F extends ClientRoute,
	TData,
	TSelectedData,
> = F extends ClientRoute
	? QueryObserverOptions<TData, RouteErrorFor<F>, TSelectedData, TData> & {
			queryKey: DataTag<QueryKey, TData, RouteErrorFor<F>>;
		}
	: never;

type OptionsArgument<TOptions> =
	Record<never, never> extends TOptions
		? [options?: TOptions]
		: [options: TOptions];

type StreamedSimpleQueryArgs<
	F extends ClientRoute,
	TSelectedData,
> = OptionsArgument<
	WithFetchOptions<
		StreamedQuerySimpleOptions<F, TSelectedData> &
			RequestOption<F, DefinedRequest<F>>,
		QueryFetchOptions
	>
>;

type StreamedReducedQueryArgs<
	F extends ClientRoute,
	TData,
	TSelectedData,
> = OptionsArgument<
	WithFetchOptions<
		StreamedQueryReducedOptions<F, TData, TSelectedData> &
			RequestOption<F, DefinedRequest<F>>,
		QueryFetchOptions
	>
>;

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

type TanstackQueryBaseRouteValue<F extends ClientRoute> = {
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

type IsStreamRoute<F extends ClientRoute> = [RouteResponseBody<F>] extends [
	never,
]
	? false
	: RouteResponseBody<F> extends AsyncIterable<unknown>
		? true
		: false;

type TanstackQueryStreamRouteValue<F extends ClientRoute> =
	IsStreamRoute<F> extends true
		? {
				// A reducer's cache data can be given as `TData`.
				streamedQueryKey: <TData = StreamedQueryDataFor<F>>(
					...args: QueryKeyArgs<F>
				) => RouteQueryKeyTag<F, TData>;
				streamedQueryOptions: {
					// Default accumulation fixes the cache data to the route's event array.
					<TSelectedData = StreamedQueryDataFor<F>>(
						...args: StreamedSimpleQueryArgs<F, TSelectedData>
					): StreamedQueryOptionsResultFor<
						F,
						StreamedQueryDataFor<F>,
						TSelectedData
					>;
					// A required initial value and reducer are the inference source for cache data.
					<TData, TSelectedData = TData>(
						...args: StreamedReducedQueryArgs<F, TData, TSelectedData>
					): StreamedQueryOptionsResultFor<F, TData, TSelectedData>;
				};
			}
		: Record<never, never>;

/**
 * The TanStack Query option and key utils of one client route. Streaming
 * routes also get `streamedQueryOptions`.
 */
export type TanstackQueryRouteValue<F extends ClientRoute> =
	TanstackQueryBaseRouteValue<F> & TanstackQueryStreamRouteValue<F>;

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
 * Infers the generated TanStack Query util tree for a client.
 *
 * @remarks The util tree mirrors the client, created with `createClient`.
 * Each route exposes query, mutation, query-key, and
 * mutation-key utils; eligible streaming routes also expose streamed query
 * options.
 *
 * @see {@link https://rest-rpc.vercel.app/docs/client/tanstack-query}
 */
export type TanstackQueryUtilsFor<T> = T extends ClientRoute
	? TanstackQueryRouteValue<T>
	: TanstackQueryTreeFor<T>;
