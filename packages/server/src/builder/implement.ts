import {
	isRouteLeaf,
	mapContractRoutes,
	type Contract,
} from "@better-rest/core/contract";
import type {
	ContractImplementer,
	ReservedImplementerKeyCheck,
} from "./implement.types.ts";
import type {
	RuntimeRouteHandler,
	ServerRouteBuilderState,
} from "./routeBuilder.types.ts";
import type { DefaultContext } from "./context.ts";
import { appendMiddleware, ServerRouteBuilder } from "./routeBuilder.ts";

const assertUnimplementedRoutes = (contract: Contract): void => {
	if (isRouteLeaf(contract)) {
		const state: ServerRouteBuilderState = contract["~betterrest"];
		if (state.handler !== undefined) {
			throw new Error("Cannot implement a route that already has a handler.");
		}
		if (state.beforeValidation || state.middleware) {
			throw new Error("Cannot implement a route that already has middleware.");
		}
		return;
	}

	for (const child of Object.values(contract)) {
		assertUnimplementedRoutes(child);
	}
};

const createImplementer = (contract: Contract): object => {
	if (isRouteLeaf(contract)) return contract;

	const append =
		(phase: "beforeValidation" | "middleware") =>
		(middleware: RuntimeRouteHandler) =>
			createImplementer(
				mapContractRoutes(
					contract,
					(definition) =>
						new ServerRouteBuilder(
							appendMiddleware(definition, phase, middleware),
						),
				) as Contract,
			);
	return {
		...contract,
		$context() {
			return this;
		},
		useBeforeValidation: append("beforeValidation"),
		use: append("middleware"),
	};
};

/**
 * Turns a contract route, or a tree of them, into server routes that need only
 * a handler.
 *
 * @see {@link https://better-rest.dev/docs/contract-first#implement-it}
 */
export function implement<const TContract extends Contract>(
	contract: TContract & ReservedImplementerKeyCheck<TContract>,
): ContractImplementer<TContract, DefaultContext> {
	assertUnimplementedRoutes(contract);
	return createImplementer(
		mapContractRoutes(
			contract,
			(definition) => new ServerRouteBuilder(definition),
		) as Contract,
	) as ContractImplementer<TContract, DefaultContext>;
}
