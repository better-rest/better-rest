import type { Contract } from "./contract.ts";
import type { RouteDefinition } from "./routeDefinition.ts";
import { resolveRoutePath } from "./path.ts";

export type ContractRouteEntry = {
	route: RouteDefinition & { path: string };
	path: string[];
};

export const isRouteLeaf = (
	value: unknown,
): value is { readonly "~betterrest": RouteDefinition } =>
	typeof value === "object" && value !== null && "~betterrest" in value;

export const mapContractRoutes = (
	contract: Contract,
	mapRoute: (route: RouteDefinition, path: string[]) => unknown,
	path: string[] = [],
): unknown =>
	isRouteLeaf(contract)
		? mapRoute(contract["~betterrest"], path)
		: Object.fromEntries(
				Object.entries(contract).map(([key, child]) => [
					key,
					mapContractRoutes(child, mapRoute, [...path, key]),
				]),
			);

export function* contractRouteEntries(
	contract: Contract,
	path: string[] = [],
): Generator<ContractRouteEntry> {
	if (isRouteLeaf(contract)) {
		const definition = contract["~betterrest"];
		const route = {
			...definition,
			path: resolveRoutePath(definition, path),
		};
		yield { route, path };
		return;
	}

	for (const [key, child] of Object.entries(contract)) {
		yield* contractRouteEntries(child, [...path, key]);
	}
}
