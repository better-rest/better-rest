import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import type { RecordSchema } from "./request.ts";
import type { ResponseOptions, RouteResponses } from "./response.ts";
import type { RouteErrorDefinition } from "./routeError.ts";

export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE" | "PATCH";

/** An absolute URL path that begins with a slash. */
export type AbsolutePath = `/${string}`;

// Interfaces have no index signature, so metadata shapes are plain objects.
export type RouteMeta = object;

/**
 * The metadata shape of every route. Augment it with `declare module
 * "@better-rest/server"`, or `"@better-rest/core"` for routes defined with it.
 *
 * @see {@link https://better-rest.dev/docs/middleware-and-context#metadata}
 */
export interface DefaultMeta {}

export type OpenApiRouteOptions = {
	/** A short summary of what the operation does. */
	summary?: string;
	/** A longer description of the operation. */
	description?: string;
	/**
	 * Used by SDK generators for method names. Defaults to the route's path in
	 * the route tree, such as `posts.get`. `""` leaves it out.
	 */
	operationId?: string;
	/** Merged with the tags of earlier calls. */
	tags?: string[];
	/** Marks the operation as deprecated. */
	deprecated?: boolean;
	/** Security requirements, referencing schemes declared in `components`. */
	security?: Array<Record<string, string[]>>;
	/** A link to external documentation of the operation. */
	externalDocs?: { url: string; description?: string };
	/** `x-` fields, merged with those of earlier calls. */
	extensions?: Record<`x-${string}`, unknown>;
};

export type RouteRequestDefinition = {
	body?: readonly StandardSchemaV1[];
	query?: readonly RecordSchema[];
	params?: readonly RecordSchema[];
	headers?: readonly RecordSchema[];
};

export type RouteErrors = {
	readonly [code: string]: RouteErrorDefinition;
};

/**
 * The definition of one route: its method, path, schemas, responses, errors
 * and metadata.
 *
 * @see {@link https://better-rest.dev/docs/route-builder}
 */
export type RouteDefinition = {
	/**
	 * The full path, including any prefix. A route without a path gets it from
	 * its keys in the route tree, and it's `undefined` until then.
	 */
	path: AbsolutePath | undefined;
	/** The prefix added before the path from the route's keys. */
	prefix?: AbsolutePath;
	method: HttpMethod;
	request?: RouteRequestDefinition;
	/** Set by `.body(form(schema))`: the request body is a form. */
	form?: boolean;
	responses: RouteResponses;
	/** Set by `.response(raw())`: the handler returns a Fetch `Response`. */
	raw?: Pick<ResponseOptions, "description">;
	errors?: RouteErrors;
	meta?: RouteMeta;
	/** Type-only: the shape declared with `$meta()` and `DefaultMeta`. */
	metaShape?: RouteMeta;
	openApi?: OpenApiRouteOptions;
};

/**
 * A route as it's served or called, with its full path. It may not set every
 * `meta` key.
 */
export type ResolvedRoute = RouteDefinition & {
	path: AbsolutePath;
	meta?: Partial<DefaultMeta>;
};

/**
 * The route a client calls. An extracted contract has little more than the
 * method and path.
 */
export type CalledRoute = Pick<ResolvedRoute, "method" | "path"> &
	Partial<ResolvedRoute>;
