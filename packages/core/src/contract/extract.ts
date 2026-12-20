import type { Contract } from "./contract.ts";
import type { RouteDefinition } from "./routeDefinition.ts";
import { resolveRoutePath } from "./path.ts";
import { mapContractRoutes } from "./traversal.ts";

/**
 * Reduces a route tree to the plain data a client needs, without server code.
 *
 * @remarks Only each route's method and path are kept, and the type is the route
 * tree's. Extraction runs the module that defines the routes, so call it
 * at build time, such as in a macro.
 *
 * @example
 * ```ts
 * import { extractContract } from "@better-rest/core";
 * import { router } from "./router.ts";
 *
 * export function getContract() {
 * 	return extractContract(router);
 * }
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/client/contract-extraction}
 */
export function extractContract<const TRouter extends Contract>(
	router: TRouter,
): TRouter {
	return mapContractRoutes(router, (route, routePath) => ({
		"~betterrest": {
			method: route.method,
			path: resolveRoutePath(route, routePath),
		},
	})) as TRouter;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const isExtractedRoute = (value: unknown): value is RouteDefinition =>
	isObject(value) &&
	typeof value.method === "string" &&
	typeof value.path === "string";

const assertExtractedContract = (value: unknown, keys: string[]): void => {
	const at = keys.length ? ` at "${keys.join(".")}"` : "";
	if (!isObject(value)) {
		throw new TypeError(`Expected an extracted contract${at}.`);
	}
	if ("~betterrest" in value) {
		if (!isExtractedRoute(value["~betterrest"])) {
			throw new TypeError(
				`Expected an extracted route with a method and path${at}.`,
			);
		}
		return;
	}
	for (const [key, child] of Object.entries(value)) {
		assertExtractedContract(child, [...keys, key]);
	}
};

/**
 * Gives an extracted contract read from JSON the type of its route tree.
 *
 * @remarks Throws a `TypeError` when the value isn't an extracted contract.
 *
 * @example
 * ```ts
 * import { contractFromJson, createClient } from "@better-rest/core";
 * import type { router } from "./router";
 * import json from "./contract.json";
 *
 * export const client = createClient(contractFromJson<typeof router>(json));
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/client/contract-extraction#without-a-macro}
 */
export function contractFromJson<TRouter extends Contract>(
	json: unknown,
): TRouter {
	assertExtractedContract(json, []);
	return json as TRouter;
}
