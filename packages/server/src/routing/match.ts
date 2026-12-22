import type { EmptyObject, Merge } from "@better-rest/core/utils";
import {
	contractRouteEntries,
	getPathParamNames,
	getPathParamSegmentName,
	isPathParamSegment,
	type AbsolutePath,
	type RouteDefinition,
} from "@better-rest/core/contract";
import type { RouteError } from "@better-rest/core";
import {
	isUncheckedSchema,
	queryArrayKeys,
	type StandardSchemaV1,
} from "@better-rest/core/standard-schema";
import type { RuntimeRouteHandler } from "../builder/routeBuilder.types.ts";
import { readRequestPathname, stripMountPath } from "./requestUrl.ts";

const splitPath = (path: string) => path.split("/").filter(Boolean);

// Routers that match in order, such as Express, need `/users/me` before
// `/users/:id`, so params sort after every static segment.
const routeOrderKey = (path: string) =>
	splitPath(path)
		.map((segment) => (isPathParamSegment(segment) ? "\uffff" : segment))
		.join("/");

const compareRouteOrder = (left: string, right: string) => {
	const leftKey = routeOrderKey(left);
	const rightKey = routeOrderKey(right);
	return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
};

export type RequestSchemas = Partial<
	Record<
		"body" | "query" | "params" | "headers",
		readonly [StandardSchemaV1, ...StandardSchemaV1[]]
	>
>;

export type RuntimeImplementation = {
	route: RouteDefinition & { path: string };
	handler: (...args: never[]) => unknown;
	middleware?: readonly RuntimeRouteHandler[];
	isStatic: boolean;
	defaultStatus: number | undefined;
	errorFactories: Readonly<Record<string, (options?: unknown) => RouteError>>;
	queryArrayKeys: ReadonlySet<string>;
	// Only the segments to validate, or `undefined` when there are none.
	requestSchemas: RequestSchemas | undefined;
};

// By default, the routes may require any initial context.
export type ImplementedRoute<TContext extends object = never> = {
	readonly "~betterrest": RouteDefinition & {
		readonly handler: (...args: never[]) => unknown;
		readonly middleware?: readonly RuntimeRouteHandler[];
		readonly static?: true;
		readonly initialContext?: (context: TContext) => void;
	};
};

export type RuntimeImplementationTree<TContext extends object = never> =
	| ImplementedRoute<TContext>
	| { readonly [key: string]: RuntimeImplementationTree<TContext> };

type InitialContextParameters<T> = T extends {
	readonly "~betterrest": { readonly initialContext?: infer TParameter };
}
	? NonNullable<TParameter>
	: T extends object
		? { [K in keyof T]: InitialContextParameters<T[K]> }[keyof T]
		: never;

// Inferring from a parameter turns the union of the routes' contexts into an
// intersection.
export type TreeInitialContext<T> =
	InitialContextParameters<T> extends (context: infer TContext) => void
		? [TContext] extends [never]
			? EmptyObject
			: Extract<Merge<TContext>, object>
		: EmptyObject;

type ErrorClass = new (options?: unknown) => RouteError;

const createErrorFactories = (
	errors: RouteDefinition["errors"] = {},
): RuntimeImplementation["errorFactories"] =>
	Object.fromEntries(
		Object.entries(errors).map(([code, definition]) => [
			code,
			(options?: unknown) => new (definition as unknown as ErrorClass)(options),
		]),
	);

// Leaves out the segments that only `type<T>()` describes. One stacked with other
// schemas stays, since it adds the whole input to the merged output.
const requestSchemasOf = (
	request: RouteDefinition["request"] = {},
): RequestSchemas | undefined => {
	const checked = Object.entries(request).filter(
		([, schemas]) => !schemas.every(isUncheckedSchema),
	);
	return checked.length > 0 ? Object.fromEntries(checked) : undefined;
};

export function toRuntimeImplementation(
	definition: ImplementedRoute["~betterrest"],
): RuntimeImplementation {
	const { handler, middleware, static: isStatic, ...route } = definition;
	if (
		route.request?.params?.length &&
		// A path from the route's keys adds no dynamic segments to the prefix.
		getPathParamNames(route.path ?? route.prefix ?? "").length === 0
	) {
		throw new Error(
			`Route "${route.method} ${route.path ?? route.prefix ?? "(derived path)"}" defines params, but its path has no dynamic segments.`,
		);
	}
	const firstStatus = Object.keys(route.responses)[0];
	return {
		route: route as RuntimeImplementation["route"],
		handler,
		middleware,
		isStatic: isStatic === true,
		defaultStatus: firstStatus === undefined ? undefined : Number(firstStatus),
		errorFactories: createErrorFactories(route.errors),
		queryArrayKeys: queryArrayKeys(route.request?.query),
		requestSchemas: requestSchemasOf(route.request),
	};
}

const segmentPattern = /^(?::[\w-]+|[\w.~@-][\w.~@:-]*)$/;

// Other characters are special to some routers, or percent-encoded by the
// client, so the route would never match.
const assertPathSyntax = (path: string) => {
	for (const segment of splitPath(path)) {
		if (segmentPattern.test(segment)) continue;
		throw new Error(
			`Route path "${path}" has an invalid segment "${segment}". A segment is a ":name" param, or letters, digits and "-._~@:".`,
		);
	}
};

// Routers disagree on which of two duplicates wins. The order key ignores param
// names, as matching does.
const assertUniqueRoutes = (routes: readonly RuntimeImplementation[]) => {
	const paths = new Map<string, string>();
	for (const { route } of routes) {
		const key = `${route.method} ${routeOrderKey(route.path)}`;
		const existing = paths.get(key);
		if (existing !== undefined) {
			throw new Error(
				`Routes "${route.method} ${existing}" and "${route.method} ${route.path}" match the same requests.`,
			);
		}
		paths.set(key, route.path);
	}
};

export function flattenRouteImplementations(
	implementation: RuntimeImplementationTree,
): RuntimeImplementation[] {
	const routes = [...contractRouteEntries(implementation)]
		.map(({ route }) =>
			toRuntimeImplementation(route as ImplementedRoute["~betterrest"]),
		)
		.sort((left, right) =>
			compareRouteOrder(left.route.path, right.route.path),
		);
	for (const { route } of routes) assertPathSyntax(route.path);
	assertUniqueRoutes(routes);
	return routes;
}

export function resolveImplementationPath(path: string): string {
	return `/${splitPath(path).join("/")}`;
}

// Most segments are not encoded, so only those with `%` are decoded.
const decodePathSegment = (segment: string) => {
	if (!segment.includes("%")) return segment;
	try {
		return decodeURIComponent(segment);
	} catch {
		// A malformed escape keeps the segment as it is instead of failing the request.
		return segment;
	}
};

type MatchedRoute<TRoute> = {
	route: TRoute;
	params: Record<string, string> | undefined;
};

type RouteLeaf<TRoute> = { route: TRoute; paramNames: readonly string[] };

type RouteNode<TRoute> = {
	staticChildren: Map<string, RouteNode<TRoute>>;
	paramChild: RouteNode<TRoute> | undefined;
	leaves: Map<string, RouteLeaf<TRoute>>;
};

const createRouteNode = <TRoute>(): RouteNode<TRoute> => ({
	staticChildren: new Map(),
	paramChild: undefined,
	leaves: new Map(),
});

const getOrCreate = <TKey, TValue>(
	map: Map<TKey, TValue>,
	key: TKey,
	create: () => TValue,
) => {
	let value = map.get(key);
	if (value === undefined) {
		value = create();
		map.set(key, value);
	}
	return value;
};

const addRoute = <TRoute extends { method: string; path: string }>(
	root: RouteNode<TRoute>,
	route: TRoute,
) => {
	let node = root;
	const paramNames: string[] = [];
	for (const segment of splitPath(route.path)) {
		const name = getPathParamSegmentName(segment);
		if (name === undefined) {
			node = getOrCreate(node.staticChildren, segment, () =>
				createRouteNode<TRoute>(),
			);
			continue;
		}
		if (paramNames.includes(name)) {
			throw new Error(
				`Route path "${route.path}" repeats the param "${name}".`,
			);
		}
		paramNames.push(name);
		node = node.paramChild ??= createRouteNode();
	}
	node.leaves.set(route.method, { route, paramNames });
};

// Matches the segments of `path` from `start`. Backtracks to the param child
// when the static branch has no route for the method.
const findLeaf = <TRoute>(
	node: RouteNode<TRoute>,
	path: string,
	start: number,
	method: string,
	values: string[],
): RouteLeaf<TRoute> | undefined => {
	if (start > path.length) return node.leaves.get(method);
	const slash = path.indexOf("/", start);
	const end = slash === -1 ? path.length : slash;
	// An empty segment, as in `/posts//comments` or `/posts/`, matches no route.
	if (end === start) return undefined;
	const segment = path.slice(start, end);
	// Looking up a param value would hash it for nothing.
	const staticChild =
		node.staticChildren.size > 0 ? node.staticChildren.get(segment) : undefined;
	const staticLeaf =
		staticChild && findLeaf(staticChild, path, end + 1, method, values);
	if (staticLeaf) return staticLeaf;
	if (!node.paramChild) return undefined;
	values.push(segment);
	const paramLeaf = findLeaf(node.paramChild, path, end + 1, method, values);
	if (!paramLeaf) values.pop();
	return paramLeaf;
};

export function createRouteMatcher<
	TRoute extends { readonly method: string; readonly path: string },
>(
	routes: readonly TRoute[],
): (
	method: string,
	url: string,
	mountPath?: AbsolutePath,
) => MatchedRoute<TRoute> | undefined {
	const root = createRouteNode<TRoute>();
	for (const route of routes) addRoute(root, route);

	return (method, url, mountPath) => {
		const pathname = readRequestPathname(url);
		const routePath = mountPath
			? stripMountPath(pathname, mountPath)
			: pathname;
		if (!routePath) return undefined;
		const routeMethod = method === "HEAD" ? "GET" : method;
		const values: string[] = [];
		const leaf = findLeaf(
			root,
			// The root path has no segments.
			routePath === "/" ? "" : routePath,
			1,
			routeMethod,
			values,
		);
		if (!leaf) return undefined;
		const { route, paramNames } = leaf;
		if (paramNames.length === 0) return { route, params: undefined };
		const params: Record<string, string> = {};
		paramNames.forEach((name, index) => {
			params[name] = decodePathSegment(values[index]!);
		});
		return { route, params };
	};
}

export type PathParams = {
	path: string;
	segmentCount: number;
	params: readonly { name: string; index: number }[];
};

export function parsePathParams(path: string): PathParams {
	const segments = splitPath(path);
	return {
		path,
		segmentCount: segments.length,
		params: segments.flatMap((segment, index) => {
			const name = getPathParamSegmentName(segment);
			return name === undefined ? [] : [{ name, index }];
		}),
	};
}

// Params are aligned to the end of `pathname`, which may start with a mount
// prefix the router did not strip.
export function readPathParams(
	{ path, segmentCount, params }: PathParams,
	pathname: string,
): Record<string, string> {
	const pathnameSegments = splitPath(pathname);
	const leadingSegments = pathnameSegments.length - segmentCount;
	if (leadingSegments < 0) {
		throw new Error(
			`Request path "${pathname}" has fewer segments than route path "${path}".`,
		);
	}

	const values: Record<string, string> = {};
	for (const { name, index } of params) {
		values[name] = decodePathSegment(
			pathnameSegments[leadingSegments + index]!,
		);
	}
	return values;
}

// Params of another route, such as a wildcard mount, are not used.
export function readAttachedPathParams(
	{ params }: PathParams,
	request: object,
): Record<string, string> | undefined {
	const values = (request as { params?: unknown }).params;
	if (typeof values !== "object" || values === null) return undefined;
	for (const { name } of params) {
		if (typeof (values as Record<string, unknown>)[name] !== "string")
			return undefined;
	}
	return values as Record<string, string>;
}

export function assertPathParams(
	{ path, params }: PathParams,
	values: Record<string, string>,
): Record<string, string> {
	for (const { name } of params) {
		if (name in values) continue;
		// Only the failure path collects every missing name for the message.
		const missing = params.filter((param) => !(param.name in values));
		throw new Error(
			`Params for route path "${path}" are missing ${missing.map((param) => `"${param.name}"`).join(", ")}.`,
		);
	}
	return values;
}
