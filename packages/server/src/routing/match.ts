import type { EmptyObject, Merge } from "@better-rest/core/utils";
import {
	contractRouteEntries,
	getPathParamNames,
	getPathParamSegmentName,
	type RouteDefinition,
} from "@better-rest/core/contract";
import type { RouteError } from "@better-rest/core";
import {
	isUncheckedSchema,
	queryArrayKeys,
	type StandardSchemaV1,
} from "@better-rest/core/standard-schema";
import type { RuntimeRouteHandler } from "../builder/routeBuilder.types.ts";
import { readRequestPathname } from "./requestUrl.ts";

const splitPath = (path: string) => path.split("/").filter(Boolean);

export type RequestSchemas = Partial<
	Record<
		"body" | "query" | "params" | "headers",
		readonly [StandardSchemaV1, ...StandardSchemaV1[]]
	>
>;

export type RuntimeImplementation = {
	route: RouteDefinition & { path: string };
	handler: RuntimeRouteHandler;
	middleware: readonly RuntimeRouteHandler[];
	// How many of the middleware run before validation.
	validateAt: number;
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
		readonly beforeValidation?: readonly RuntimeRouteHandler[];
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
	const {
		handler,
		beforeValidation = [],
		middleware = [],
		static: isStatic,
		...route
	} = definition;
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
		handler: handler as RuntimeRouteHandler,
		middleware: [...beforeValidation, ...middleware],
		validateAt: beforeValidation.length,
		isStatic: isStatic === true,
		defaultStatus: firstStatus === undefined ? undefined : Number(firstStatus),
		errorFactories: Object.fromEntries(
			Object.entries(route.errors ?? {}).map(([code, definition]) => {
				const ErrorClass = definition as unknown as new (
					options?: unknown,
				) => RouteError;
				return [code, (options?: unknown) => new ErrorClass(options)];
			}),
		),
		queryArrayKeys: queryArrayKeys(route.request?.query),
		requestSchemas: requestSchemasOf(route.request),
	};
}

const segmentPattern = /^(?::[\w-]+|[\w.~@-][\w.~@:-]*)$/;

// Other characters are special to some routers, or percent-encoded by the
// client, so the route would never match.
const assertPathSyntax = (path: string) => {
	const segments = splitPath(path);
	for (const [index, segment] of segments.entries()) {
		if (segmentPattern.test(segment)) continue;
		if (segment === "*" && index === segments.length - 1) continue;
		throw new Error(
			`Route path "${path}" has an invalid segment "${segment}". A segment is a ":name" param, letters, digits and "-._~@:", or a "*" at the end.`,
		);
	}
};

// Routers disagree on which of two duplicates wins. Matching ignores param names.
const assertUniqueRoutes = (routes: readonly RuntimeImplementation[]) => {
	const paths = new Map<string, string>();
	for (const { route } of routes) {
		const key = `${route.method} ${splitPath(route.path)
			.map((segment) => (segment.startsWith(":") ? ":" : segment))
			.join("/")}`;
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
	const routes = [...contractRouteEntries(implementation)].map(({ route }) =>
		toRuntimeImplementation(route as ImplementedRoute["~betterrest"]),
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
	// The routes of a `/*` after this node.
	wildcards: Map<string, RouteLeaf<TRoute>>;
};

const createRouteNode = <TRoute>(): RouteNode<TRoute> => ({
	staticChildren: new Map(),
	paramChild: undefined,
	leaves: new Map(),
	wildcards: new Map(),
});

const addRoute = <TRoute extends { method: string; path: string }>(
	root: RouteNode<TRoute>,
	route: TRoute,
) => {
	let node = root;
	const paramNames: string[] = [];
	for (const segment of splitPath(route.path)) {
		if (segment === "*") {
			paramNames.push(segment);
			node.wildcards.set(route.method, { route, paramNames });
			return;
		}
		const name = getPathParamSegmentName(segment);
		if (name === undefined) {
			let child = node.staticChildren.get(segment);
			if (!child) {
				child = createRouteNode();
				node.staticChildren.set(segment, child);
			}
			node = child;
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

// The GET route answers HEAD requests, unless there's a HEAD route.
const leafFor = <TLeaf>(leaves: Map<string, TLeaf>, method: string) =>
	leaves.get(method) ?? (method === "HEAD" ? leaves.get("GET") : undefined);

// Matches the segments of `path` from `start`. Backtracks to the param child
// when the static branch has no route for the method.
const findLeaf = <TRoute>(
	node: RouteNode<TRoute>,
	path: string,
	start: number,
	method: string,
	values: string[],
): RouteLeaf<TRoute> | undefined => {
	if (start > path.length) return leafFor(node.leaves, method);
	const slash = path.indexOf("/", start);
	const end = slash === -1 ? path.length : slash;
	// Only a wildcard matches an empty segment, as in `/posts//comments` or
	// `/posts/`.
	if (end > start) {
		const segment = path.slice(start, end);
		// Looking up a param value would hash it for nothing.
		const staticChild =
			node.staticChildren.size > 0
				? node.staticChildren.get(segment)
				: undefined;
		const staticLeaf =
			staticChild && findLeaf(staticChild, path, end + 1, method, values);
		if (staticLeaf) return staticLeaf;
		if (node.paramChild) {
			values.push(segment);
			const paramLeaf = findLeaf(
				node.paramChild,
				path,
				end + 1,
				method,
				values,
			);
			if (paramLeaf) return paramLeaf;
			values.pop();
		}
	}
	const wildcard = leafFor(node.wildcards, method);
	if (wildcard) values.push(path.slice(start));
	return wildcard;
};

export function createRouteMatcher<
	TRoute extends { readonly method: string; readonly path: string },
>(
	routes: readonly TRoute[],
): (method: string, url: string) => MatchedRoute<TRoute> | undefined {
	const root = createRouteNode<TRoute>();
	for (const route of routes) addRoute(root, route);

	return (method, url) => {
		const pathname = readRequestPathname(url);
		const values: string[] = [];
		const leaf =
			// The root path has no segments.
			(pathname === "/" && leafFor(root.leaves, method)) ||
			findLeaf(root, pathname, 1, method, values);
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
