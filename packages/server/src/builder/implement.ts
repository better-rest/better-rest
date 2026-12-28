import {
	isRouteLeaf,
	mapContractRoutes,
	type Contract,
} from "@better-rest/core/contract";
import type { ContractImplementer } from "./implement.types.ts";
import type {
	RuntimeRouteHandler,
	ServerRouteBuilderState,
} from "./routeBuilder.types.ts";
import type { DefaultContext } from "./context.ts";
import { appendStep, ServerRouteBuilder } from "./routeBuilder.ts";

const assertUnimplementedRoutes = (contract: Contract): void => {
	if (isRouteLeaf(contract)) {
		const state: ServerRouteBuilderState = contract["~betterrest"];
		if (state.handler !== undefined) {
			throw new Error("Cannot implement a route that already has a handler.");
		}
		if (state.guards || state.middleware) {
			throw new Error(
				"Cannot implement a route that already has guards or middleware.",
			);
		}
		return;
	}

	for (const child of Object.values(contract)) {
		assertUnimplementedRoutes(child);
	}
};

type RouterInput =
	| RuntimeRouteHandler
	| ServerRouteBuilder
	| { [key: string]: RouterInput };

const completeRoutes = (
	implementer: Contract,
	routes: RouterInput,
): unknown => {
	if (typeof routes === "function") {
		return (implementer as unknown as ServerRouteBuilder).handler(routes);
	}
	if (isRouteLeaf(routes)) return routes;
	const children = implementer as Record<string, Contract>;
	return Object.fromEntries(
		Object.entries(routes).map(([key, child]) => [
			key,
			// A group that isn't in the contract has only finished routes.
			completeRoutes(children[key] ?? {}, child),
		]),
	);
};

const createImplementer = (contract: Contract): object => {
	if (isRouteLeaf(contract)) return contract;

	const append =
		(steps: "guards" | "middleware") => (step: RuntimeRouteHandler) =>
			createImplementer(
				mapContractRoutes(
					contract,
					(definition) =>
						new ServerRouteBuilder(appendStep(definition, steps, step)),
				) as Contract,
			);
	return {
		routes: contract,
		router: (routes: RouterInput) => completeRoutes(contract, routes),
		$context() {
			return this;
		},
		guard: append("guards"),
		use: append("middleware"),
	};
};

/**
 * Turns a contract route into a server route that needs only a handler, or a
 * tree of them into a `router()` that needs a handler for each.
 *
 * @see {@link https://better-rest.dev/docs/contract-first#implement-it}
 */
export function implement<const TContract extends Contract>(
	contract: TContract,
): ContractImplementer<TContract, DefaultContext> {
	assertUnimplementedRoutes(contract);
	return createImplementer(
		mapContractRoutes(
			contract,
			(definition) => new ServerRouteBuilder(definition),
		) as Contract,
	) as ContractImplementer<TContract, DefaultContext>;
}
