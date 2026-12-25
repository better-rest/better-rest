import type { Contract } from "../contract/contract.ts";
import { toOpenApiPath } from "../contract/path.ts";
import { contractRouteEntries } from "../contract/traversal.ts";
import type {
	OpenApiOperation,
	OperationTransformContext,
	SchemaConverter,
} from "./operation.ts";
import type { RouteResponses } from "../contract/response.ts";
import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import { type } from "../standard-schema/type.ts";
import { createDocumentSchemas } from "./components.ts";
import { createOperation } from "./operation.ts";
import {
	isObject,
	withStandardJsonSchema,
} from "../standard-schema/jsonSchema.ts";

type OpenApiPathItem = Partial<
	Record<"get" | "post" | "put" | "delete" | "patch", OpenApiOperation>
>;

/** An OpenAPI document. */
export type OpenApiDocument = {
	/** The OpenAPI version. */
	openapi: `3.${0 | 1 | 2}.${number}`;
	/** The URI of the document itself. */
	$self?: string;
	/** The default JSON Schema dialect of the document's schemas. */
	jsonSchemaDialect?: string;
	/** API metadata, with any other Info Object fields. */
	info: {
		title: string;
		version: string;
		description?: string;
		[key: string]: unknown;
	};
	/** Server URLs, with any other Server Object fields. */
	servers?: Array<{
		url: string;
		description?: string;
		[key: string]: unknown;
	}>;
	/** Generated OpenAPI paths keyed by path template. */
	paths: Record<string, OpenApiPathItem>;
	/** Reusable OpenAPI components such as security schemes. */
	components?: Record<string, unknown>;
	/** Tags that group operations, with any other Tag Object fields. */
	tags?: Array<{ name: string; description?: string; [key: string]: unknown }>;
	/** Security requirements of every operation, referencing schemes declared in `components`. */
	security?: Array<Record<string, string[]>>;
	/** A link to external documentation of the API. */
	externalDocs?: { url: string; description?: string; [key: string]: unknown };
	/** OpenAPI extension fields. */
	[key: `x-${string}`]: unknown;
};

/**
 * Options of `createOpenApiDocument()`.
 *
 * @remarks The document fields are copied to the document as they are.
 *
 * @see {@link https://better-rest.dev/docs/openapi#document-options}
 */
export type CreateOpenApiDocumentOptions = Partial<
	Omit<OpenApiDocument, "info" | "paths">
> & {
	/** `title` defaults to `"API"` and `version` to `"0.0.0"`. */
	info?: Partial<OpenApiDocument["info"]>;
	/**
	 * Converts schemas that don't implement Standard JSON Schema, or that their
	 * library fails to convert, such as Zod with dates. A schema that neither this
	 * nor its library converts is documented as `{}`.
	 */
	schemaConverter?: SchemaConverter;
	/**
	 * Experimental: the responses of routes that don't define them, as data that
	 * `@better-rest/openapi-inference` generates from their TypeScript types.
	 */
	inferredResponses?: InferredResponses;
	/** Changes each generated operation. */
	transformOperation?: (context: OperationTransformContext) => OpenApiOperation;
};

type InferredResponses = {
	/** Responses by status, by the route's path in the tree, such as `posts.get`. */
	routes: Record<
		string,
		Record<
			string,
			{
				body?: Record<string, unknown>;
				sse?: Record<string, unknown>;
				headers?: Record<string, unknown>;
			}
		>
	>;
	/** The definitions the schemas reference. */
	$defs: Record<string, unknown>;
};

// Gives inferred responses the form of defined ones, so both are documented the
// same way. Their schemas are never validated, only looked up.
const createInferredSchemas = (inferred: InferredResponses | undefined) => {
	const jsonSchemas = new Map<StandardSchemaV1, Record<string, unknown>>();
	const toSchema = (jsonSchema: Record<string, unknown>) => {
		const schema = type<Record<string, unknown>>();
		jsonSchemas.set(schema, { ...jsonSchema, $defs: inferred?.$defs });
		return schema;
	};
	const responsesOf = (routePath: readonly string[]): RouteResponses =>
		Object.fromEntries(
			Object.entries(inferred?.routes[routePath.join(".")] ?? {}).map(
				([status, response]) => [
					status,
					Object.fromEntries(
						Object.entries(response).map(([part, jsonSchema]) => [
							part,
							toSchema(jsonSchema),
						]),
					),
				],
			),
		);
	return { jsonSchemas, responsesOf };
};

/**
 * Generates an OpenAPI document from a route tree or contract.
 *
 * @see {@link https://better-rest.dev/docs/openapi}
 */
export function createOpenApiDocument(
	contract: Contract,
	options: CreateOpenApiDocumentOptions = {},
): OpenApiDocument {
	const {
		openapi = "3.2.1",
		info,
		schemaConverter,
		inferredResponses,
		transformOperation,
		...fields
	} = options;
	const document: OpenApiDocument = {
		openapi,
		info: { title: "API", version: "0.0.0", ...info },
		...fields,
		paths: {},
	};

	// OpenAPI 3.1 and later use JSON Schema 2020-12.
	const convertSchema = withStandardJsonSchema(
		schemaConverter,
		openapi.startsWith("3.0") ? "openapi-3.0" : "draft-2020-12",
	);
	const inferred = createInferredSchemas(inferredResponses);
	const schemas = createDocumentSchemas(
		(schema, mode) =>
			inferred.jsonSchemas.get(schema) ?? convertSchema(schema, mode),
	);
	const operations = [...contractRouteEntries(contract)].map(
		({ route, path: routePath }) => ({
			route,
			routePath,
			operation: createOperation(
				Object.keys(route.responses).length === 0 && !route.raw
					? { ...route, responses: inferred.responsesOf(routePath) }
					: route,
				{ openapi, schemas },
				routePath,
			),
		}),
	);

	const ownSchemas = isObject(fields.components?.schemas)
		? fields.components.schemas
		: {};
	const generated = schemas.nameComponents(Object.keys(ownSchemas));
	if (Object.keys(generated).length > 0) {
		document.components = {
			...fields.components,
			schemas: { ...ownSchemas, ...generated },
		};
	}

	for (const context of operations) {
		const path = toOpenApiPath(context.route.path);
		const method = context.route.method.toLowerCase() as keyof OpenApiPathItem;
		document.paths[path] ??= {};
		document.paths[path][method] =
			transformOperation?.(context) ?? context.operation;
	}

	return document;
}
