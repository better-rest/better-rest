import type {
	DefaultMeta,
	RouteRequestDefinition,
	RouteDefinition,
} from "../contract/routeDefinition.ts";
import type {
	ResponseDefinition,
	ResponseHeadersSchema,
} from "../contract/response.ts";
import type { RouteErrorDefinition } from "../contract/routeError.ts";
import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import type { DocumentSchemas, SchemaProperty } from "./components.ts";
import { contentTypesOf } from "../contract/headers.ts";
import { getPathParamNames } from "../contract/path.ts";
import { queryArrayKeys } from "../standard-schema/jsonSchema.ts";

type OpenApiSchema = Record<string, unknown>;

type OpenApiParameter = {
	name: string;
	in: "path" | "query" | "header" | "cookie";
	required?: boolean;
	description?: string;
	deprecated?: boolean;
	style?: "form";
	explode?: boolean;
	schema?: OpenApiSchema;
	content?: Record<string, { schema?: OpenApiSchema }>;
};

type OpenApiRequestBody = {
	required?: boolean;
	description?: string;
	content: Record<string, { schema?: OpenApiSchema }>;
};

type OpenApiResponse = {
	description?: string;
	headers?: Record<
		string,
		{ description?: string; required?: boolean; schema?: OpenApiSchema }
	>;
	content?: Record<
		string,
		{ schema?: OpenApiSchema; itemSchema?: OpenApiSchema }
	>;
};

type OpenApiExternalDocs = {
	url: string;
	description?: string;
};

export type OpenApiOperation = {
	operationId?: string;
	summary?: string;
	description?: string;
	tags?: string[];
	deprecated?: boolean;
	parameters?: OpenApiParameter[];
	requestBody?: OpenApiRequestBody;
	responses: Record<string, OpenApiResponse>;
	security?: Array<Record<string, string[]>>;
	externalDocs?: OpenApiExternalDocs;
	[key: `x-${string}`]: unknown;
};

export type SchemaConverter = (
	schema: StandardSchemaV1,
	mode: "input" | "output",
) => OpenApiSchema | undefined;

export type OperationTransformContext = {
	/** The route, with `meta` typed by `DefaultMeta`. */
	route: Omit<RouteDefinition, "meta"> & { meta?: Partial<DefaultMeta> };
	routePath: readonly string[];
	operation: OpenApiOperation;
};

type CreateOperationOptions = {
	openapi: string;
	schemas: DocumentSchemas;
};

const toContent = (contentTypes: readonly string[], schema: OpenApiSchema) =>
	Object.fromEntries(contentTypes.map((type) => [type, { schema }]));

// Parameter and header objects carry their own description, which tools show
// instead of the schema's.
const describedBy = (schema: OpenApiSchema) => ({
	...(typeof schema.description === "string" && {
		description: schema.description,
	}),
	...(schema.deprecated === true && { deprecated: true }),
});

// OpenAPI ignores these header parameters: the body's content type, the
// content types the client accepts, and the credentials `security` describes.
const ignoredHeaders = new Set(["content-type", "accept", "authorization"]);

const createParameters = (
	schemas: readonly StandardSchemaV1[] | undefined,
	location: "path" | "query" | "header",
	documentSchemas: DocumentSchemas,
): OpenApiParameter[] => {
	if (!schemas) return [];

	const arrayKeys = location === "query" ? queryArrayKeys(schemas) : undefined;
	const byName = new Map<string, SchemaProperty[]>();
	for (const schema of schemas) {
		for (const property of documentSchemas.toProperties(schema, "input")) {
			const stacked = byName.get(property.name) ?? [];
			stacked.push(property);
			byName.set(property.name, stacked);
		}
	}

	return [...byName].flatMap(([name, properties]) => {
		if (location === "header" && ignoredHeaders.has(name)) return [];
		const [property] = properties;
		const propertySchema =
			properties.length === 1
				? property!.toSchema()
				: { allOf: properties.map(({ toSchema }) => toSchema()) };
		const resolved = properties.length === 1 ? property!.resolved : {};
		const parameter: OpenApiParameter = {
			name,
			in: location,
			required: location === "path" || properties.some((p) => p.required),
			...describedBy(resolved),
			schema: propertySchema,
		};
		// Arrays are documented as repeated keys when the server also receives them
		// without `[]`, and otherwise as the `name[]` keys the client sends.
		if (arrayKeys?.has(name)) {
			return { ...parameter, style: "form", explode: true };
		}
		return location === "query" && resolved.type === "array"
			? { ...parameter, name: `${name}[]`, style: "form", explode: true }
			: parameter;
	});
};

// OpenAPI requires a parameter for every segment of the path template.
const createPathParameters = (
	route: RouteDefinition & { path: string },
	schemas: DocumentSchemas,
): OpenApiParameter[] => {
	const fromSchema = new Map(
		createParameters(route.request?.params, "path", schemas).map(
			(parameter) => [parameter.name, parameter],
		),
	);
	return getPathParamNames(route.path).map(
		(name) =>
			fromSchema.get(name) ?? {
				name,
				in: "path",
				required: true,
				schema: { type: "string" },
			},
	);
};

const createRequestBody = (
	request: RouteRequestDefinition | undefined,
	schemas: DocumentSchemas,
): OpenApiRequestBody | undefined => {
	if (!request?.body) return undefined;

	const convertedSchemas = request.body.map((schema) =>
		schemas.toSchema(schema, "input"),
	);
	// A schema can't tell whether it accepts a missing body, so a defined body
	// is documented as required.
	return {
		required: true,
		content: toContent(
			contentTypesOf(request.headers ?? [], schemas.converter, "input"),
			convertedSchemas.length === 1
				? convertedSchemas[0]!
				: { allOf: convertedSchemas },
		),
	};
};

const createResponse = (
	responseDefinition: ResponseDefinition,
	{ openapi, schemas }: CreateOperationOptions,
): OpenApiResponse => {
	const { body, sse } = responseDefinition;
	const headers = createResponseHeaders(responseDefinition.headers, schemas);
	const response: OpenApiResponse = {
		...(responseDefinition.description && {
			description: responseDefinition.description,
		}),
		...(headers ? { headers } : {}),
	};
	// Before 3.2, OpenAPI can't describe the events of a stream.
	if (sse && !openapi.startsWith("3.2.")) {
		return { ...response, content: { "text/event-stream": {} } };
	}
	// The schema describes each event, whose JSON `data` the sse schema
	// validates, as OpenAPI 3.2 models Server-Sent Events.
	if (sse) {
		return {
			...response,
			content: {
				"text/event-stream": {
					itemSchema: {
						type: "object",
						required: ["data"],
						properties: {
							data: {
								type: "string",
								contentMediaType: "application/json",
								contentSchema: schemas.toSchema(sse, "output"),
							},
							event: { type: "string" },
							id: { type: "string" },
							retry: { type: "integer", minimum: 0 },
						},
					},
				},
			},
		};
	}
	if (!body) return response;

	return {
		...response,
		content: toContent(
			contentTypesOf(
				responseDefinition.headers ? [responseDefinition.headers] : [],
				schemas.converter,
				"output",
			),
			schemas.toSchema(body, "output"),
		),
	};
};

const createResponseHeaders = (
	headers: ResponseHeadersSchema | undefined,
	schemas: DocumentSchemas,
): OpenApiResponse["headers"] | undefined => {
	if (!headers) return undefined;

	const entries = schemas
		.toProperties(headers, "output")
		// The `content-type` header is the body's content key instead.
		.filter(({ name }) => name !== "content-type")
		.map(({ name, required, resolved, toSchema }) => [
			name,
			{
				...describedBy(resolved),
				...(required && { required: true }),
				schema: toSchema(),
			},
		]);
	return entries.length > 0 ? Object.fromEntries(entries) : undefined;
};

const createErrorBodySchema = (
	code: string,
	definition: RouteErrorDefinition,
	schemas: DocumentSchemas,
): OpenApiSchema => ({
	type: "object",
	properties: {
		// OpenAPI 3.0 has no `const`.
		code: { type: "string", enum: [code] },
		message: { type: "string" },
		...(definition.data && {
			data: schemas.toSchema(definition.data, "output"),
		}),
	},
	required: definition.data ? ["code", "message", "data"] : ["code", "message"],
});

const createErrorResponses = (
	errors: Readonly<Record<string, RouteErrorDefinition>>,
	schemas: DocumentSchemas,
) => {
	const byStatus = new Map<number, [string, RouteErrorDefinition][]>();
	for (const [code, definition] of Object.entries(errors)) {
		const group = byStatus.get(definition.status) ?? [];
		group.push([code, definition]);
		byStatus.set(definition.status, group);
	}

	const responses: Record<string, OpenApiResponse> = {};
	for (const [status, group] of byStatus) {
		const bodies = group.map(([code, definition]) =>
			createErrorBodySchema(code, definition, schemas),
		);
		const headers = Object.assign(
			{},
			...group.map(([, definition]) =>
				createResponseHeaders(definition.headers, schemas),
			),
		);
		const description = group
			.flatMap(([, definition]) => definition.description ?? [])
			.join("\n");
		responses[status] = {
			...(description && { description }),
			...(Object.keys(headers).length > 0 ? { headers } : {}),
			content: {
				"application/json": {
					schema: bodies.length === 1 ? bodies[0] : { oneOf: bodies },
				},
			},
		};
	}
	return responses;
};

const createResponses = (
	route: RouteDefinition,
	options: CreateOperationOptions,
) => {
	const { schemas } = options;
	const defined = Object.entries(route.responses);
	const errors = createErrorResponses(route.errors ?? {}, schemas);
	// `default` documents responses without a schema without claiming a status,
	// and keeps the required Responses Object non-empty.
	if (defined.length === 0) {
		return {
			default: route.raw
				? { ...route.raw }
				: {
						description:
							"Response inferred from the route handler; not documented.",
					},
			...errors,
		};
	}

	const responses: Record<string, OpenApiResponse> = {};
	for (const [status, definition] of defined) {
		responses[status] = createResponse(definition, options);
	}

	return { ...responses, ...errors };
};

export const createOperation = (
	route: RouteDefinition & { path: string },
	options: CreateOperationOptions,
	routePath: readonly string[],
): OpenApiOperation => {
	const { request } = route;
	const { schemas } = options;
	const parameters = [
		...createPathParameters(route, schemas),
		...createParameters(request?.query, "query", schemas),
		...createParameters(request?.headers, "header", schemas),
	];
	const requestBody = createRequestBody(request, schemas);
	const responses: Record<string, OpenApiResponse> = createResponses(
		route,
		options,
	);
	// Before 3.2, responses require a description.
	if (!options.openapi.startsWith("3.2.")) {
		for (const response of Object.values(responses)) {
			response.description ??= "";
		}
	}
	const { extensions, operationId, ...openApi } = route.openApi ?? {};
	// The key path is unique in the tree. A route that sets `operationId`, even
	// to an empty value, keeps its own.
	const id =
		route.openApi && "operationId" in route.openApi
			? operationId
			: routePath.join(".");
	return {
		...(id ? { operationId: id } : {}),
		...openApi,
		...extensions,
		...(parameters.length > 0 ? { parameters } : {}),
		...(requestBody ? { requestBody } : {}),
		responses,
	};
};
