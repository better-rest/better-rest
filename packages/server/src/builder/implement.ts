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
import { ServerRouteBuilder } from "./routeBuilder.ts";

const assertUnimplementedRoutes = (contract: Contract): void => {
	if (isRouteLeaf(contract)) {
		const state: ServerRouteBuilderState = contract["~betterrest"];
		if (state.handler !== undefined) {
			throw new Error("Cannot implement a route that already has a handler.");
		}
		if ((state.middleware?.length ?? 0) > 0) {
			throw new Error("Cannot implement a route that already has middleware.");
		}
		return;
	}

	for (const child of Object.values(contract)) {
		assertUnimplementedRoutes(child);
	}
};

const appendMiddlewareToRoutes = (
	contract: Contract,
	middleware: RuntimeRouteHandler,
): Contract =>
	mapContractRoutes(contract, (definition) => {
		const state: ServerRouteBuilderState = definition;
		return new ServerRouteBuilder({
			...state,
			middleware: [...(state.middleware ?? []), middleware],
		});
	}) as Contract;

const createImplementer = (contract: Contract): object => {
	if (isRouteLeaf(contract)) return contract;

	return {
		...contract,
		$context() {
			return this;
		},
		use(callback: RuntimeRouteHandler) {
			return createImplementer(appendMiddlewareToRoutes(contract, callback));
		},
	};
};

/**
 * Turns a contract route, or a tree of them, into server routes that need only
 * a handler. Add context and middleware to the result.
 *
 * @see {@link https://better-rest.vercel.app/docs/contract-first}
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
