import {
	copySchema,
	isObject,
	lookUpReference,
	referenceKey,
	resolveReference,
	type JsonSchema,
	type Reference,
} from "../standard-schema/jsonSchema.ts";
import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import type { SchemaConverter } from "./operation.ts";

type Component = {
	name: string;
	schema: unknown;
	// The references to it, which get its name once every component is known.
	references: Reference[];
	inOutput: boolean;
};

export type SchemaProperty = {
	name: string;
	required: boolean;
	// The property's schema, with the keywords of a schema it references.
	resolved: JsonSchema;
	toSchema: () => JsonSchema;
};

export type DocumentSchemas = {
	converter: SchemaConverter;
	toSchema: (schema: StandardSchemaV1, mode: "input" | "output") => JsonSchema;
	toProperties: (
		schema: StandardSchemaV1,
		mode: "input" | "output",
	) => SchemaProperty[];
	// Names the components and returns them, once every schema is converted.
	nameComponents: (takenNames: Iterable<string>) => JsonSchema;
};

// Libraries number the recursive schemas that have no name.
const generatedKey = /^(#|\d+|__schema\d+)$/;

const componentName = (ref: string, definition: JsonSchema) => {
	const key = referenceKey(ref);
	const name = generatedKey.test(key) ? definition.title || "Schema" : key;
	return String(name).replace(/[^\w.-]+/g, "_");
};

const withoutDefinitions = ({
	$schema: _schema,
	$defs: _defs,
	definitions: _definitions,
	...schema
}: JsonSchema): JsonSchema => schema;

export const createDocumentSchemas = (
	converter: SchemaConverter,
): DocumentSchemas => {
	const components = new Map<string, Component>();

	// Equal for definitions with the same name and content, including everything
	// they reference. Numbers stand for definitions that were already visited.
	const contentOf = (
		root: JsonSchema,
		ref: string,
		visited: JsonSchema[] = [],
	): unknown => {
		const definition = lookUpReference(root, ref);
		if (!definition) return ref;
		const index = visited.indexOf(definition);
		if (index !== -1) return index;
		visited.push(definition);
		return [
			componentName(ref, definition),
			copySchema(withoutDefinitions(definition), (reference) => {
				Object.assign(reference, {
					$ref: contentOf(root, reference.$ref, visited),
				});
			}),
		];
	};

	const toDocumentSchema = (
		root: JsonSchema,
		schema: JsonSchema,
		mode: "input" | "output",
	) =>
		copySchema(withoutDefinitions(schema), (reference) => {
			const { $ref } = reference;
			const definition = lookUpReference(root, $ref);
			// Other references point to the user's components or outside the document.
			if (!definition) return;
			const key = JSON.stringify(contentOf(root, $ref));
			let component = components.get(key);
			if (!component) {
				component = {
					name: componentName($ref, definition),
					schema: undefined,
					references: [],
					inOutput: mode === "output",
				};
				components.set(key, component);
				component.schema = toDocumentSchema(root, definition, mode);
			}
			component.references.push(reference);
		}) as JsonSchema;

	return {
		converter,
		toSchema: (schema, mode) => {
			const root = converter(schema, mode) ?? {};
			const converted = toDocumentSchema(root, root, mode);
			// A schema that references itself is a component as a whole.
			const component = components.get(JSON.stringify(contentOf(root, "#")));
			if (!component) return converted;
			const reference = { $ref: "" };
			component.references.push(reference);
			return reference;
		},
		toProperties: (schema, mode) => {
			const root = converter(schema, mode) ?? {};
			const { properties, required } = resolveReference(root, root);
			return Object.entries(isObject(properties) ? properties : {}).map(
				([name, property]) => ({
					name,
					required: Array.isArray(required) && required.includes(name),
					resolved: isObject(property) ? resolveReference(root, property) : {},
					// A property can also be `true` or `false`.
					toSchema: () =>
						isObject(property)
							? toDocumentSchema(root, property, mode)
							: (property as JsonSchema),
				}),
			);
		},
		nameComponents: (takenNames) => {
			const taken = new Set(takenNames);
			const schemas: JsonSchema = {};
			const assign = (component: Component, name: string) => {
				let unique = name;
				for (let n = 2; taken.has(unique); n++) unique = `${name}${n}`;
				taken.add(unique);
				schemas[unique] = component.schema;
				for (const reference of component.references) {
					reference.$ref = `#/components/schemas/${unique}`;
				}
			};
			// The first component of a name keeps it, preferring what responses
			// contain, before any suffixed name could take it.
			const byName = new Map<string, Component>();
			const repeated: Component[] = [];
			for (const component of [...components.values()].sort(
				(a, b) => Number(b.inOutput) - Number(a.inOutput),
			)) {
				if (byName.has(component.name)) repeated.push(component);
				else byName.set(component.name, component);
			}
			for (const [name, component] of byName) assign(component, name);
			for (const component of repeated) {
				const { name, inOutput } = component;
				const isInputOfOutput = !inOutput && byName.get(name)?.inOutput;
				assign(component, isInputOfOutput ? `${name}Input` : name);
			}
			return schemas;
		},
	};
};
