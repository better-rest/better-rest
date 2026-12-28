import {
	isRouteLeaf,
	mapContractRoutes,
	type Contract,
} from "@better-rest/core/contract";
import type { ContractImplementer, ContractTree } from "./implement.types.ts";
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
			throw new TypeError(
				"Cannot implement a route that already has a handler.",
			);
		}
		if (state.guards || state.middleware) {
			throw new TypeError(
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
	| { readonly "~betterrest": ServerRouteBuilderState }
	| { [key: string]: RouterInput };

const sharesSteps = (
	shared: ServerRouteBuilderState,
	route: ServerRouteBuilderState,
) =>
	(["guards", "middleware"] as const).every((steps) =>
		(shared[steps] ?? []).every(
			(step, index) => step === route[steps]?.[index],
		),
	);

const completeRoutes = (
	routes: Contract,
	input: RouterInput,
	path: string[] = [],
): unknown => {
	if (!isRouteLeaf(routes)) {
		return Object.fromEntries(
			Object.entries(routes).map(([key, child]) => [
				key,
				completeRoutes(child, (input as Record<string, RouterInput>)[key]!, [
					...path,
					key,
				]),
			]),
		);
	}
	if (typeof input === "function") {
		return (routes as unknown as ServerRouteBuilder).handler(input);
	}
	// A guard that adds no context isn't in the route's type, so a route that
	// skips it, such as an authentication check, would go unnoticed.
	if (
		!sharesSteps(
			routes["~betterrest"],
			input["~betterrest"] as ServerRouteBuilderState,
		)
	) {
		throw new Error(
			`Route "${path.join(".")}" doesn't have the guards and middleware of this router. Complete it from the \`routes\` of the same implementer.`,
		);
	}
	return input;
};

const createImplementer = (routes: ContractTree): object => {
	const append =
		(steps: "guards" | "middleware") => (step: RuntimeRouteHandler) =>
			createImplementer(
				mapContractRoutes(
					routes,
					(definition) =>
						new ServerRouteBuilder(appendStep(definition, steps, step)),
				) as ContractTree,
			);
	return {
		routes,
		router: (input: RouterInput) => completeRoutes(routes, input),
		$context() {
			return this;
		},
		guard: append("guards"),
		use: append("middleware"),
	};
};

/**
 * Implements a contract on the server. `router()` completes it, with a handler
 * for each route.
 *
 * @see {@link https://better-rest.dev/docs/contract-first#implement-it}
 */
export function implement<const TContract extends ContractTree>(
	contract: TContract,
): ContractImplementer<TContract, DefaultContext> {
	assertUnimplementedRoutes(contract);
	return createImplementer(
		mapContractRoutes(
			contract,
			(definition) => new ServerRouteBuilder(definition),
		) as ContractTree,
	) as ContractImplementer<TContract, DefaultContext>;
}
