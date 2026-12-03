import type {
	StandardJSONSchemaV1,
	StandardSchemaV1,
} from "./standardSchema.ts";

type JsonSchema = Record<string, unknown>;

const isObject = (value: unknown): value is JsonSchema =>
	typeof value === "object" && value !== null && !Array.isArray(value);

// The converter Standard JSON Schema adds next to `validate`, as Zod 4.2+,
// ArkType and Valibot's `toStandardJsonSchema()` do.
const standardJsonSchemaOf = (
	schema: StandardSchemaV1,
): StandardJSONSchemaV1.Converter | undefined => {
	const { jsonSchema } = schema[
		"~standard"
	] as Partial<StandardJSONSchemaV1.Props>;
	return isObject(jsonSchema) &&
		typeof jsonSchema.input === "function" &&
		typeof jsonSchema.output === "function"
		? jsonSchema
		: undefined;
};

/**
 * The JSON Schema a schema's own Standard JSON Schema converter generates.
 * `undefined` when the schema has none, or when it can't represent the
 * schema, such as the output of a transform, and throws as the spec allows.
 */
export const toStandardJsonSchema = (
	schema: StandardSchemaV1,
	mode: "input" | "output",
	target: StandardJSONSchemaV1.Target,
): JsonSchema | undefined => {
	const converter = standardJsonSchemaOf(schema);
	if (!converter) return undefined;
	try {
		const jsonSchema = converter[mode]({ target });
		return isObject(jsonSchema) ? jsonSchema : undefined;
	} catch {
		return undefined;
	}
};

/**
 * A converter that falls back to a schema's own Standard JSON Schema
 * converter for the schemas the given one doesn't convert, or for all of them
 * without one.
 */
export const withStandardJsonSchema =
	(
		converter:
			| ((
					schema: StandardSchemaV1,
					mode: "input" | "output",
			  ) => JsonSchema | undefined)
			| undefined,
		target: StandardJSONSchemaV1.Target,
	) =>
	(
		schema: StandardSchemaV1,
		mode: "input" | "output",
	): JsonSchema | undefined =>
		converter?.(schema, mode) ?? toStandardJsonSchema(schema, mode, target);

/**
 * The query keys whose input JSON Schema is an array, read from the top-level
 * `properties` of the query schemas that implement Standard JSON Schema.
 */
export const queryArrayKeys = (
	schemas: readonly StandardSchemaV1[] | undefined,
): ReadonlySet<string> => {
	const keys = new Set<string>();
	for (const schema of schemas ?? []) {
		const properties = toStandardJsonSchema(
			schema,
			"input",
			"draft-2020-12",
		)?.properties;
		if (!isObject(properties)) continue;
		for (const [key, property] of Object.entries(properties)) {
			if (isObject(property) && property.type === "array") keys.add(key);
		}
	}
	return keys;
};
