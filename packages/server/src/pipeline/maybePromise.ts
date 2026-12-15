import type { MaybePromise } from "@better-rest/core/utils";

// Pipeline steps stay synchronous when schemas, handlers and codecs are, so
// such requests avoid microtask hops.

export const mapMaybePromise = <T, R>(
	value: MaybePromise<T>,
	map: (value: T) => MaybePromise<R>,
): MaybePromise<R> => (value instanceof Promise ? value.then(map) : map(value));

type AwaitedAll<T extends readonly unknown[]> = {
	readonly [K in keyof T]: Awaited<T[K]>;
};

export const allMaybePromise = <T extends readonly unknown[] | []>(
	values: T,
): MaybePromise<AwaitedAll<T>> =>
	values.some((value) => value instanceof Promise)
		? Promise.all(values)
		: (values as AwaitedAll<T>);
