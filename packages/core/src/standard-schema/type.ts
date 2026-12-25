import { isThenable } from "../utils/isThenable.ts";
import type { MaybePromise } from "../utils/typeUtils.ts";
import type { StandardSchemaV1 } from "./standardSchema.ts";

const UNCHECKED_SCHEMA_VENDOR = "better-rest";

// Shared by every `type<T>()`, so servers can recognize it and skip it.
const accept = <T>(value: unknown): StandardSchemaV1.Result<T> => ({
	value: value as T,
});

export const isUncheckedSchema = (schema: StandardSchemaV1): boolean =>
	schema["~standard"].validate === accept;

type TypeMapper = (input: never) => unknown;

/**
 * Creates a schema that types a value and accepts it as it is, or passes it
 * through `map`, which can check or convert it.
 *
 * @see {@link http-behavior/validation#types-without-validation}
 */
export function type<TInput>(): StandardSchemaV1<TInput, TInput>;
export function type<TMapper extends TypeMapper>(
	map: TMapper,
): StandardSchemaV1<Parameters<TMapper>[0], Awaited<ReturnType<TMapper>>>;
export function type<TInput, TOutput = TInput>(
	map: (input: TInput) => MaybePromise<TOutput>,
): StandardSchemaV1<TInput, TOutput>;
export function type<TInput, TOutput = TInput>(
	map?: (input: TInput) => MaybePromise<TOutput>,
): StandardSchemaV1<TInput, TOutput> {
	return {
		"~standard": {
			version: 1,
			vendor: UNCHECKED_SCHEMA_VENDOR,
			// Synchronous unless `map` returns a promise, so it can be an error's
			// schema, which must be synchronous.
			validate:
				map === undefined
					? accept
					: (value) => {
							const mapped = map(value as TInput);
							return isThenable(mapped)
								? mapped.then((output) => ({ value: output }))
								: { value: mapped };
						},
		},
	};
}
