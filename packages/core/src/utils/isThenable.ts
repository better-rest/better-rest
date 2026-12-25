import type { MaybePromise } from "./typeUtils.ts";

export const isThenable = <T>(value: MaybePromise<T>): value is Promise<T> =>
	typeof (value as Promise<T> | null | undefined)?.then === "function";
