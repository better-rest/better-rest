import type { MaybePromise } from "@better-rest/core/utils";

// Pipeline steps stay synchronous when schemas and handlers are, so such
// requests avoid microtask hops.

export const mapMaybePromise = <T, R>(
	value: MaybePromise<T>,
	map: (value: T) => MaybePromise<R>,
): MaybePromise<R> => (value instanceof Promise ? value.then(map) : map(value));
