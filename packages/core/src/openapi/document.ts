import type { Contract } from "../contract/contract.ts";
import { toOpenApiPath } from "../contract/path.ts";
import { contractRouteEntries } from "../contract/traversal.ts";
import type {
	OpenApiOperation,
	OperationTransformContext,
	SchemaConverter,
} from "./operation.ts";
import { createOperation } from "./operation.ts";
import { withStandardJsonSchema } from "../standard-schema/jsonSchema.ts";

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
 * @see {@link https://better-rest.vercel.app/docs/openapi#document-options}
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
	/** Changes each generated operation. */
	transformOperation?: (context: OperationTransformContext) => OpenApiOperation;
};

/**
 * Generates an OpenAPI document from a route tree or contract.
 *
 * @see {@link https://better-rest.vercel.app/docs/openapi}
 */
export function createOpenApiDocument(
	contract: Contract,
	options: CreateOpenApiDocumentOptions = {},
): OpenApiDocument {
	const {
		openapi = "3.2.1",
		info,
		schemaConverter,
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
	const operationOptions = {
		openapi,
		schemaConverter: withStandardJsonSchema(
			schemaConverter,
			openapi.startsWith("3.0") ? "openapi-3.0" : "draft-2020-12",
		),
		transformOperation,
	};
	for (const { route, path: routePath } of contractRouteEntries(contract)) {
		const path = toOpenApiPath(route.path);
		const method = route.method.toLowerCase() as keyof OpenApiPathItem;
		document.paths[path] ??= {};
		document.paths[path][method] = createOperation(
			route,
			operationOptions,
			routePath,
		);
	}

	return document;
}
