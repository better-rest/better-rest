import type { SchemaConverter } from "../openapi/operation.ts";
import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import { isObject, resolveReference } from "../standard-schema/jsonSchema.ts";

type UppercaseKeys<T> = T extends object
	? string extends keyof T
		? never // Records like `z.record()` have no names to check.
		: Exclude<keyof T & string, Lowercase<keyof T & string>>
	: never;

// Received header names are lowercase, so a name with uppercase letters never
// matches.
type UppercaseHeaderNames<THeaders> = THeaders extends StandardSchemaV1
	? UppercaseKeys<StandardSchemaV1.InferInput<THeaders>>
	: UppercaseKeys<THeaders>;

export type LowercaseHeadersCheck<THeaders> = [
	UppercaseHeaderNames<THeaders>,
] extends [never]
	? unknown
	: {
			"~error": `Header names must be lowercase: ${UppercaseHeaderNames<THeaders>}`;
		};

export type LowercaseHeadersOptionCheck<TOptions> = TOptions extends {
	headers: infer THeaders;
}
	? { headers: LowercaseHeadersCheck<THeaders> }
	: unknown;

// A `content-type` schema without readable values allows any type. Without the
// header, a response body is JSON, and a request body is JSON or multipart,
// which is what the server accepts.
export const contentTypesOf = (
	headers: readonly StandardSchemaV1[],
	converter: SchemaConverter | undefined,
	mode: "input" | "output",
): readonly string[] => {
	for (const schema of headers) {
		const root = converter?.(schema, mode) ?? {};
		const { properties } = resolveReference(root, root);
		const property = isObject(properties)
			? properties["content-type"]
			: undefined;
		const header = isObject(property)
			? resolveReference(root, property)
			: undefined;
		if (!header) continue;
		if (typeof header.const === "string") return [header.const];
		if (Array.isArray(header.enum)) return header.enum.map(String);
		return ["*/*"];
	}
	return mode === "input"
		? ["application/json", "multipart/form-data"]
		: ["application/json"];
};
