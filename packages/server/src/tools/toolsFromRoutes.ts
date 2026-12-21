import {
	RouteError,
	type CreateOpenApiDocumentOptions,
} from "@better-rest/core";
import { normalizeMediaType } from "@better-rest/core/body";
import {
	contentTypesOf,
	contractRouteEntries,
	getPathParamNames,
	type DefaultMeta,
	type ResponseDefinition,
	type RouteDefinition,
} from "@better-rest/core/contract";
import {
	withStandardJsonSchema,
	type StandardSchemaV1,
} from "@better-rest/core/standard-schema";
import type { EmptyObject } from "@better-rest/core/utils";
import { toToolResult } from "./toolResult.ts";
import { call } from "../pipeline/call.ts";
import {
	InternalServerError,
	RequestValidationIssues,
	toSentIssues,
} from "../pipeline/errors.ts";
import type { ContextOption, OptionsArgs } from "../pipeline/handleOptions.ts";
import type {
	ImplementedRoute,
	RuntimeImplementationTree,
	TreeInitialContext,
} from "../routing/match.ts";

/** A JSON Schema object. */
export type JsonSchema = Record<string, unknown>;

/** A JSON value. */
export type JsonValue =
	| string
	| number
	| boolean
	| null
	| JsonValue[]
	| { [key: string]: JsonValue };

/**
 * Hints about a tool's behavior, the `annotations` of an MCP tool.
 *
 * @see {@link https://better-rest.vercel.app/docs/tooling/mcp-tools#tools}
 */
export type ToolAnnotations = {
	/** A human-readable title of the tool. */
	title?: string;
	/** The tool does not modify its environment. */
	readOnlyHint?: boolean;
	/** The tool may perform destructive updates. Meaningful only when `readOnlyHint` is `false`. */
	destructiveHint?: boolean;
	/** Calling the tool again with the same arguments has no additional effect. */
	idempotentHint?: boolean;
	/** The tool interacts with an open world of external entities. */
	openWorldHint?: boolean;
};

/**
 * A tool definition, shaped like the MCP `Tool` of protocol revision
 * 2026-07-28.
 *
 * @see {@link https://better-rest.vercel.app/docs/tooling/mcp-tools#tools}
 */
export type ToolDefinition = {
	/** The name the model calls the tool by. */
	name: string;
	/** A human-readable title. */
	title?: string;
	/** What the tool does, which models read to choose a tool. */
	description?: string;
	/** The JSON Schema of the arguments, an object. */
	inputSchema: JsonSchema & { type: "object" };
	/** The JSON Schema of a successful result's `structuredContent`. */
	outputSchema?: JsonSchema;
	/** Hints about the tool's behavior. */
	annotations?: ToolAnnotations;
};

/**
 * A block of a tool result's content, shaped like an MCP content block of
 * protocol revision 2026-07-28. Binary data is base64.
 *
 * @see {@link https://better-rest.vercel.app/docs/tooling/mcp-tools#results}
 */
export type ToolContent =
	| { type: "text"; text: string }
	| { type: "image"; data: string; mimeType: string }
	| { type: "audio"; data: string; mimeType: string }
	| {
			type: "resource";
			resource:
				| { uri: string; mimeType: string; text: string }
				| { uri: string; mimeType: string; blob: string };
	  };

/**
 * The result of a tool call, shaped like the MCP `CallToolResult` of protocol
 * revision 2026-07-28.
 *
 * @see {@link https://better-rest.vercel.app/docs/tooling/mcp-tools#results}
 */
export type ToolResult = {
	/**
	 * The body by its content type, or the error as JSON text. Empty without a
	 * body.
	 */
	content: ToolContent[];
	/** The body, when it's JSON. */
	structuredContent?: JsonValue;
	/** Set when the call failed, with the error as JSON in `content`. */
	isError?: boolean;
};

/**
 * Options of a tool call.
 *
 * @see {@link https://better-rest.vercel.app/docs/tooling/mcp-tools#serve-over-mcp}
 */
export type ToolCallOptions<TContext extends object = EmptyObject> =
	ContextOption<TContext>;

/**
 * A tool: its definition and a function that calls it.
 *
 * @see {@link https://better-rest.vercel.app/docs/tooling/mcp-tools}
 */
export type AgentTool<TContext extends object = EmptyObject> = {
	/** The tool definition, as registered with an MCP server or agent SDK. */
	definition: ToolDefinition;
	/**
	 * Runs the tool with the model's arguments. Never rejects: errors resolve as
	 * results with `isError`.
	 */
	call: (
		args: Record<string, unknown>,
		...options: OptionsArgs<TContext, ToolCallOptions<TContext>>
	) => Promise<ToolResult>;
};

/**
 * Options of `createToolsFromRoutes()`.
 *
 * @see {@link https://better-rest.vercel.app/docs/tooling/mcp-tools#options}
 */
export type CreateToolsFromRoutesOptions = {
	/**
	 * Converts schemas that don't implement Standard JSON Schema. An argument
	 * that neither this nor the schema's library converts accepts any value.
	 */
	schemaConverter?: CreateOpenApiDocumentOptions["schemaConverter"];
	/**
	 * Called with each error a call returns. An error that isn't a `RouteError`
	 * arrives as `INTERNAL_SERVER_ERROR` with the original as its `cause`.
	 */
	onError?: (error: RouteError) => void;
};

type Converter = NonNullable<CreateToolsFromRoutesOptions["schemaConverter"]>;

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

// Hosts accept tool names of letters, digits, `_` and `-`.
const toToolName = (routePath: readonly string[]) =>
	routePath.join("_").replace(/[^A-Za-z0-9_-]/g, "_");

const allOf = (schemas: readonly JsonSchema[]): JsonSchema =>
	schemas.length === 1 ? schemas[0]! : { allOf: schemas };

const hasRequired = (schema: JsonSchema): boolean =>
	(Array.isArray(schema.required) && schema.required.length > 0) ||
	(Array.isArray(schema.allOf) &&
		schema.allOf.some((part) => isObject(part) && hasRequired(part)));

const isJsonType = (contentType: string) => {
	const mediaType = normalizeMediaType(contentType);
	return mediaType === "application/json" || mediaType.endsWith("+json");
};

// `structuredContent` must match the output schema in every result, so a
// route has one only when its body is always JSON. With several defined
// responses, the body depends on the status.
const toOutputSchema = (
	responses: readonly ResponseDefinition[],
	converter: Converter | undefined,
) => {
	const [response, ...otherResponses] = responses;
	if (!response?.body || otherResponses.length > 0) return;
	const contentTypes = response.headers
		? contentTypesOf([response.headers], converter, "output")
		: ["application/json"];
	if (!contentTypes.every(isJsonType)) return;
	const schema = converter?.(response.body, "output");
	// An empty schema describes nothing, and would require structured content
	// from bodies that aren't JSON, such as a `Blob`.
	return schema && Object.keys(schema).length > 0 ? schema : undefined;
};

const createToolDefinition = (
	route: RouteDefinition & { path: string },
	routePath: readonly string[],
	converter: Converter | undefined,
): ToolDefinition | undefined => {
	const responses = Object.values(route.responses);
	if (responses.some((response) => response.sse)) return;

	const convert = (schemas: readonly StandardSchemaV1[]) =>
		schemas.map((schema) => converter?.(schema, "input") ?? {});
	const { params, query, headers, body } = route.request ?? {};
	// Tool arguments are JSON, so a route must accept a JSON body.
	if (body) {
		const accepted = contentTypesOf(headers ?? [], converter, "input");
		if (!accepted.includes("application/json") && !accepted.includes("*/*")) {
			return;
		}
	}

	const properties: Record<string, JsonSchema> = {};
	const required: string[] = [];
	const add = (name: string, schema: JsonSchema, isRequired: boolean) => {
		properties[name] = schema;
		if (isRequired) required.push(name);
	};

	// Without a params schema, path params are strings, as they are received.
	const pathParams = getPathParamNames(route.path);
	if (pathParams.length > 0) {
		add(
			"params",
			params
				? allOf(convert(params))
				: {
						type: "object",
						properties: Object.fromEntries(
							pathParams.map((name) => [name, { type: "string" }]),
						),
						required: pathParams,
					},
			true,
		);
	}
	if (query) {
		const schema = allOf(convert(query));
		add("query", schema, hasRequired(schema));
	}
	if (headers) {
		const schema = allOf(convert(headers));
		add("headers", schema, hasRequired(schema));
	}
	if (body) add("body", allOf(convert(body)), true);

	const outputSchema = toOutputSchema(responses, converter);

	const { summary, description } = route.openApi ?? {};
	return {
		name: toToolName(routePath),
		...(summary && { title: summary }),
		description: description ?? summary ?? `${route.method} ${route.path}`,
		inputSchema: {
			type: "object",
			properties,
			...(required.length > 0 && { required }),
		},
		...(outputSchema && { outputSchema }),
		...(route.method === "GET"
			? { annotations: { readOnlyHint: true } }
			: (route.method === "PUT" || route.method === "DELETE") && {
					annotations: { idempotentHint: true },
				}),
	};
};

const toErrorText = (error: RouteError) => {
	const { code, status, message, data, cause } = error;
	// The model fixes its arguments with the issues, which are about its own
	// input.
	const sent =
		cause instanceof RequestValidationIssues ? toSentIssues(cause) : data;
	return JSON.stringify({
		code,
		status,
		message,
		...(sent !== undefined && { data: sent }),
	});
};

const toErrorResult = (error: RouteError): ToolResult => {
	let text: string;
	try {
		text = toErrorText(error);
	} catch (cause) {
		// As over HTTP, an error JSON can't encode is a server bug.
		text = toErrorText(new InternalServerError({ cause }));
	}
	return { content: [{ type: "text", text }], isError: true };
};

const createCall =
	(
		route: ImplementedRoute,
		name: string,
		onError: CreateToolsFromRoutesOptions["onError"],
	) =>
	async (
		{ params, query, headers, body }: Record<string, unknown>,
		options: ToolCallOptions<object> = {},
	) => {
		const request = {
			...(params !== undefined && { params }),
			...(query !== undefined && { query }),
			headers: {
				...(isObject(headers) && headers),
				...(body !== undefined && { "content-type": "application/json" }),
			},
			...(body !== undefined && { body }),
		};
		try {
			const result = await call(route, {
				...request,
				context: options.context,
			} as never);
			return await toToolResult(result, name);
		} catch (error) {
			// As over HTTP, the model doesn't receive what isn't a `RouteError`.
			const sent =
				error instanceof RouteError
					? error
					: new InternalServerError({ cause: error });
			onError?.(sent);
			return toErrorResult(sent);
		}
	};

/**
 * Turns routes into tools that agents can call, over MCP or in an agent SDK.
 *
 * @remarks Each tool call runs the route with its validation and middleware.
 * Arguments are JSON, so routes whose request body isn't are left out. A result
 * holds the body by its content type: JSON, text, or base64 images, audio and
 * files, with a byte stream read to its end. Routes that stream events are left
 * out. Two routes whose tool names are the same throw.
 *
 * @see {@link https://better-rest.vercel.app/docs/tooling/mcp-tools}
 */
export function createToolsFromRoutes<
	TRouter extends RuntimeImplementationTree,
>(
	router: TRouter,
	options: CreateToolsFromRoutesOptions = {},
): Array<
	AgentTool<TreeInitialContext<TRouter>> & {
		/** The route's definition, with its metadata. */
		route: Omit<RouteDefinition, "meta"> & {
			path: string;
			meta?: Partial<DefaultMeta>;
		};
		/** The route's path in the tree, such as `["posts", "get"]`. */
		routePath: readonly string[];
	}
> {
	const { schemaConverter, onError } = options;
	// MCP tool schemas are JSON Schema 2020-12.
	const converter = withStandardJsonSchema(schemaConverter, "draft-2020-12");
	const tools = [];
	const names = new Set<string>();
	for (const { route, path } of contractRouteEntries(router)) {
		const definition = createToolDefinition(route, path, converter);
		if (!definition) continue;
		if (names.has(definition.name)) {
			throw new Error(`Two routes have the tool name "${definition.name}".`);
		}
		names.add(definition.name);
		const leaf = { "~betterrest": route } as unknown as ImplementedRoute;
		tools.push({
			definition,
			route,
			routePath: path,
			call: createCall(
				leaf,
				definition.name,
				onError,
			) as AgentTool<object>["call"],
		});
	}
	return tools as never;
}
