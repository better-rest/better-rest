import type { RouteDefinition } from "./routeDefinition.ts";

/**
 * A route definition or nested object tree of route definitions.
 *
 * @see {@link https://better-rest.dev/docs/route-builder}
 */
export type Contract =
	| { readonly "~betterrest": RouteDefinition }
	| { [key: string]: Contract };
