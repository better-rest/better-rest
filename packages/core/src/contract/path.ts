import type { AbsolutePath, RouteDefinition } from "./routeDefinition.ts";

// Rejects a path that ends with a slash, which doubles the slash where it is
// joined with another path.
export type NoTrailingSlashCheck<TPath extends string> =
	TPath extends `${string}/`
		? { "~error": `Path "${TPath}" must not end with a slash, such as "/api".` }
		: unknown;

// The root path is only a slash.
export type RoutePathCheck<TPath> = TPath extends "/"
	? unknown
	: TPath extends string
		? NoTrailingSlashCheck<TPath>
		: unknown;

export const joinPrefix = (
	prefix: AbsolutePath | undefined,
	path: AbsolutePath,
): AbsolutePath =>
	prefix === undefined ? path : path === "/" ? prefix : `${prefix}${path}`;

// Prefixes routes once a trailing slash is removed, so `/` is no prefix.
export const mountPrefix = (
	mountPath: AbsolutePath | undefined,
): AbsolutePath | undefined =>
	mountPath?.endsWith("/")
		? ((mountPath.slice(0, -1) || undefined) as AbsolutePath | undefined)
		: mountPath;

// A defined path already includes the prefix.
export const resolveRoutePath = (
	route: Pick<RouteDefinition, "path" | "prefix">,
	treePath: readonly string[],
): AbsolutePath =>
	route.path ?? joinPrefix(route.prefix, `/${treePath.join("/")}`);

// A wildcard is a param named `*`, whose value can have slashes.
export const getPathParamSegmentName = (segment: string) => {
	if (segment === "*") return segment;
	return segment.length > 1 && segment.startsWith(":")
		? segment.slice(1)
		: undefined;
};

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
		: TSegment extends "*"
			? TSegment
			: never;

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

export const toOpenApiPath = (path: string) =>
	replacePathParams(path, (name) => `{${name}}`);
