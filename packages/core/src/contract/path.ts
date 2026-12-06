import type { AbsolutePath, RouteDefinition } from "./routeDefinition.ts";

/** Rejects a path that ends with a slash, which doubles the slash where it is joined with another path. */
export type NoTrailingSlashCheck<TPath extends string> =
	TPath extends `${string}/`
		? { "~error": `Path "${TPath}" must not end with a slash, such as "/api".` }
		: unknown;

/** Joins a prefix and a path. The `/` path resolves to the prefix itself. */
export const joinPrefix = (
	prefix: AbsolutePath | undefined,
	path: AbsolutePath,
): AbsolutePath =>
	prefix === undefined ? path : path === "/" ? prefix : `${prefix}${path}`;

/** The defined path, which includes the prefix, or the prefix followed by the path from the route's keys. */
export const resolveRoutePath = (
	route: Pick<RouteDefinition, "path" | "prefix">,
	treePath: readonly string[],
): AbsolutePath =>
	route.path ?? joinPrefix(route.prefix, `/${treePath.join("/")}`);

export const getPathParamSegmentName = (segment: string) =>
	segment.length > 1 && segment.startsWith(":") ? segment.slice(1) : undefined;

export const isPathParamSegment = (segment: string) =>
	getPathParamSegmentName(segment) !== undefined;

export const getPathParamNames = (path: string) =>
	path.split("/").flatMap((segment) => {
		const name = getPathParamSegmentName(segment);
		return name === undefined ? [] : [name];
	});

type PathParamSegmentName<TSegment extends string> =
	TSegment extends `:${infer TName}`
		? TName extends ""
			? never
			: TName
		: never;

/** The names of the dynamic segments of a literal path, or `never` without any. */
export type PathParamNames<TPath> =
	TPath extends `${infer TSegment}/${infer TRest}`
		? PathParamSegmentName<TSegment> | PathParamNames<TRest>
		: TPath extends string
			? PathParamSegmentName<TPath>
			: never;

export const replacePathParams = (
	path: string,
	replace: (name: string) => string,
) =>
	path
		.split("/")
		.map((segment) => {
			const name = getPathParamSegmentName(segment);
			return name === undefined ? segment : replace(name);
		})
		.join("/");

/** Rewrites `:name` params to the `{name}` form OpenAPI paths use. */
export const toOpenApiPath = (path: string) =>
	replacePathParams(path, (name) => `{${name}}`);
