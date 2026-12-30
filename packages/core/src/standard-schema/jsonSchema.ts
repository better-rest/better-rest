import type {
	StandardJSONSchemaV1,
	StandardSchemaV1,
} from "./standardSchema.ts";

/** A JSON Schema object. */
export type JsonSchema = Record<string, unknown>;

export type SchemaConverter = (
	schema: StandardSchemaV1,
	mode: "input" | "output",
) => JsonSchema | undefined;

export const isObject = (value: unknown): value is JsonSchema =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const decodeKey = (key: string) =>
	key.replaceAll("~1", "/").replaceAll("~0", "~");

export const referenceKey = (ref: string): string =>
	decodeKey(ref.slice(ref.lastIndexOf("/") + 1));

export const lookUpReference = (
	root: JsonSchema,
	ref: string,
): JsonSchema | undefined => {
	const [start, ...keys] = ref.split("/");
	if (start !== "#") return undefined;
	let value: unknown = root;
	for (const key of keys) {
		value = (value as JsonSchema | undefined)?.[decodeKey(key)];
	}
	return isObject(value) ? value : undefined;
};

// Merges the definition a schema references into it. For OpenAPI 3.0, where a
// reference can't have siblings, libraries wrap it in an `allOf`.
export const resolveReference = (
	root: JsonSchema,
	schema: JsonSchema,
): JsonSchema => {
	const { allOf } = schema;
	const { $ref } =
		Array.isArray(allOf) && allOf.length === 1 && isObject(allOf[0])
			? allOf[0]
			: schema;
	const definition =
		typeof $ref === "string" ? lookUpReference(root, $ref) : undefined;
	return definition
		? { ...resolveReference(root, definition), ...schema }
		: schema;
};

export type Reference = { $ref: string };

export const copySchema = (
	value: unknown,
	onReference: (reference: Reference) => void,
): unknown => {
	if (Array.isArray(value)) {
		return value.map((item) => copySchema(item, onReference));
	}
	if (!isObject(value)) return value;
	const copy = Object.fromEntries(
		Object.entries(value).map(([key, child]) => [
			key,
			copySchema(child, onReference),
		]),
	);
	if (typeof copy.$ref === "string") onReference(copy as Reference);
	return copy;
};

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

// By default, one field that JSON Schema can't describe, such as a date, fails
// the whole schema in these libraries.
const libraryOptions: Record<string, Record<string, unknown>> = {
	zod: { unrepresentable: "any" },
	valibot: { errorMode: "ignore" },
};

export const toStandardJsonSchema = (
	schema: StandardSchemaV1,
	mode: "input" | "output",
	target: StandardJSONSchemaV1.Target,
): JsonSchema | undefined => {
	const converter = standardJsonSchemaOf(schema);
	if (!converter) return undefined;
	try {
		const jsonSchema = converter[mode]({
			target,
			libraryOptions: libraryOptions[schema["~standard"].vendor],
		});
		return isObject(jsonSchema) ? jsonSchema : undefined;
	} catch {
		// A library can still throw, such as for an unsupported target.
		return undefined;
	}
};

export const withStandardJsonSchema =
	(
		converter: SchemaConverter | undefined,
		target: StandardJSONSchemaV1.Target,
	) =>
	(
		schema: StandardSchemaV1,
		mode: "input" | "output",
	): JsonSchema | undefined =>
		converter?.(schema, mode) ?? toStandardJsonSchema(schema, mode, target);

export const arrayKeysOf = (
	schemas: readonly StandardSchemaV1[] | undefined,
): ReadonlySet<string> => {
	const keys = new Set<string>();
	for (const schema of schemas ?? []) {
		const root = toStandardJsonSchema(schema, "input", "draft-2020-12") ?? {};
		const { properties } = resolveReference(root, root);
		if (!isObject(properties)) continue;
		for (const [key, property] of Object.entries(properties)) {
			if (
				isObject(property) &&
				resolveReference(root, property).type === "array"
			) {
				keys.add(key);
			}
		}
	}
	return keys;
};
