import type { EmptyObject, Merge } from "@better-rest/core/utils";
import {
	contractRouteEntries,
	getPathParamNames,
	getPathParamSegmentName,
	type ResponseDefinition,
	type RouteDefinition,
	type RouteRequestDefinition,
} from "@better-rest/core/contract";
import type { RouteError } from "@better-rest/core";
import {
	isUncheckedSchema,
	arrayKeysOf,
	type StandardSchemaV1,
} from "@better-rest/core/standard-schema";
import type { RuntimeRouteHandler } from "../builder/routeBuilder.types.ts";
import { setKey } from "./setKey.ts";
import { readRequestPathname } from "./requestUrl.ts";

const splitPath = (path: string) => path.split("/").filter(Boolean);

export type ResponseSchemas = Pick<
	ResponseDefinition,
	"headers" | "body" | "sse"
>;

export type RuntimeResponse = {
	hasBody: boolean;
	isSse: boolean;
	// Only the schemas to validate, or `undefined` when there are none.
	schemas: ResponseSchemas | undefined;
};

export type RuntimeImplementation = {
	route: RouteDefinition & { path: string };
	handler: RuntimeRouteHandler;
	guards: readonly RuntimeRouteHandler[];
	middleware: readonly RuntimeRouteHandler[];
	defaultStatus: number | undefined;
	errorFactories: Readonly<Record<string, (options?: unknown) => RouteError>>;
	queryArrayKeys: ReadonlySet<string>;
	// `undefined` when the body is not a form.
	formArrayKeys: ReadonlySet<string> | undefined;
	// Only the segments to validate, or `undefined` when there are none.
	requestSchemas: RouteRequestDefinition | undefined;
	responses: Readonly<Record<number, RuntimeResponse>>;
};

// By default, the routes may require any initial context.
export type ImplementedRoute<TContext extends object = never> = {
	readonly "~betterrest": RouteDefinition & {
		readonly handler: (...args: never[]) => unknown;
		readonly guards?: readonly RuntimeRouteHandler[];
		readonly middleware?: readonly RuntimeRouteHandler[];
		readonly initialContext?: (context: TContext) => void;
	};
};

/**
 * A route tree, as `createApp()` takes it. By default, its routes may require any
 * initial context.
 *
 * @see {@link https://better-rest.dev/docs/server/serving-routes#create-an-app}
 */
export type Router<TContext extends object = never> =
	| ImplementedRoute<TContext>
	| { readonly [key: string]: Router<TContext> };

type InitialContextParameters<T> = T extends {
	readonly "~betterrest": { readonly initialContext?: infer TParameter };
}
	? NonNullable<TParameter>
	: T extends object
		? { [K in keyof T]: InitialContextParameters<T[K]> }[keyof T]
		: never;

/**
 * The initial context that the routes of a {@link Router} require.
 *
 * @see {@link https://better-rest.dev/docs/middleware-and-context#context}
 */
export type RouterContext<TRouter> =
	// Inferring from a parameter turns the union of the routes' contexts into an
	// intersection.
	InitialContextParameters<TRouter> extends (context: infer TContext) => void
		? [TContext] extends [never]
			? EmptyObject
			: Extract<Merge<TContext>, object>
		: EmptyObject;

// Leaves out what only `type<T>()` describes. One stacked with other schemas
// stays, since it adds the whole input to the merged output.
const schemasToValidate = <
	TSchemas extends Record<
		string,
		StandardSchemaV1 | readonly StandardSchemaV1[] | undefined
	>,
>(
	schemas: TSchemas,
): Partial<TSchemas> | undefined => {
	const checked = Object.entries(schemas).filter(
		([, schema]) => schema && ![schema].flat().every(isUncheckedSchema),
	);
	return checked.length > 0
		? (Object.fromEntries(checked) as Partial<TSchemas>)
		: undefined;
};

export function toRuntimeImplementation(
	definition: ImplementedRoute["~betterrest"],
): RuntimeImplementation {
	const { handler, guards = [], middleware = [], ...route } = definition;
	if (
		route.request?.params?.length &&
		// A path from the route's keys adds no dynamic segments to the prefix.
		getPathParamNames(route.path ?? route.prefix ?? "").length === 0
	) {
		throw new TypeError(
			`Route "${route.method} ${route.path ?? route.prefix ?? "(derived path)"}" defines params, but its path has no dynamic segments.`,
		);
	}
	const firstStatus = Object.keys(route.responses)[0];
	return {
		route: route as RuntimeImplementation["route"],
		handler: handler as RuntimeRouteHandler,
		guards,
		middleware,
		defaultStatus: firstStatus === undefined ? undefined : Number(firstStatus),
		errorFactories: Object.fromEntries(
			Object.entries(route.errors ?? {}).map(([code, definition]) => {
				const ErrorClass = definition as unknown as new (
					options?: unknown,
				) => RouteError;
				return [code, (options?: unknown) => new ErrorClass(options)];
			}),
		),
		queryArrayKeys: arrayKeysOf(route.request?.query),
		formArrayKeys: route.form ? arrayKeysOf(route.request?.body) : undefined,
		requestSchemas: schemasToValidate(route.request ?? {}),
		responses: Object.fromEntries(
			Object.entries(route.responses).map(
				([status, { headers, body, sse }]) => [
					status,
					{
						hasBody: body !== undefined,
						isSse: sse !== undefined,
						schemas: schemasToValidate({ headers, body, sse }),
					},
				],
			),
		),
	};
}

const segmentPattern = /^(?::[\w-]+|[\w.~@-][\w.~@:-]*)$/;

// Other characters are special to some routers, or percent-encoded by the
// client, so the route would never match.
const assertPathSyntax = (path: string) => {
	for (const segment of splitPath(path)) {
		if (segmentPattern.test(segment)) continue;
		throw new TypeError(
			`Route path "${path}" has an invalid segment "${segment}". A segment is a ":name" param, or letters, digits and "-._~@:".`,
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
	implementation: Router,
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

export type MatchedRoute<TRoute> = {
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

const addRoute = <TRoute extends { method: string; path: string }>(
	root: RouteNode<TRoute>,
	route: TRoute,
) => {
	let node = root;
	const paramNames: string[] = [];
	for (const segment of splitPath(route.path)) {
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
			throw new TypeError(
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
): (method: string, url: string) => MatchedRoute<TRoute> | undefined {
	const root = createRouteNode<TRoute>();
	for (const route of routes) addRoute(root, route);

	return (method, url) => {
		const pathname = readRequestPathname(url);
		// The GET route answers HEAD requests.
		const routeMethod = method === "HEAD" ? "GET" : method;
		const values: string[] = [];
		const leaf =
			// The root path has no segments.
			(pathname === "/" && root.leaves.get(routeMethod)) ||
			findLeaf(root, pathname, 1, routeMethod, values);
		if (!leaf) return undefined;
		const { route, paramNames } = leaf;
		if (paramNames.length === 0) return { route, params: undefined };
		const params: Record<string, string> = {};
		paramNames.forEach((name, index) => {
			setKey(params, name, decodePathSegment(values[index]!));
		});
		return { route, params };
	};
}
