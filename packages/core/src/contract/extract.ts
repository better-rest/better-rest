import type { Contract } from "./contract.ts";
import { resolveRoutePath } from "./path.ts";
import { mapContractRoutes } from "./traversal.ts";
import { isObject } from "../standard-schema/jsonSchema.ts";

/**
 * Reduces a route tree to the plain data a client needs, without server code.
 *
 * @remarks Keeps only what sending a request needs, with the type of the route
 * tree. Extraction runs the module that defines the routes, so call it at build
 * time, such as in a macro.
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
 * @see {@link https://better-rest.dev/docs/client/contract-extraction}
 */
export function extractContract<const TRouter extends Contract>(
	router: TRouter,
): TRouter {
	return mapContractRoutes(router, (route, routePath) => ({
		"~betterrest": {
			method: route.method,
			path: resolveRoutePath(route, routePath),
			...(route.form && { form: true }),
		},
	})) as TRouter;
}

const assertExtractedContract = (value: unknown, keys: string[]): void => {
	const at = keys.length ? ` at "${keys.join(".")}"` : "";
	if (!isObject(value)) {
		throw new TypeError(`Expected an extracted contract${at}.`);
	}
	if ("~betterrest" in value) {
		const route = value["~betterrest"];
		if (
			!isObject(route) ||
			typeof route.method !== "string" ||
			typeof route.path !== "string"
		) {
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
 * @see {@link https://better-rest.dev/docs/client/contract-extraction#without-a-macro}
 */
export function contractFromJson<TRouter extends Contract>(
	json: unknown,
): TRouter {
	assertExtractedContract(json, []);
	return json as TRouter;
}
