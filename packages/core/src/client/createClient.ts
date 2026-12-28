import type { Contract } from "../contract/contract.ts";
import type {
	AbsolutePath,
	CalledRoute,
	RouteDefinition,
} from "../contract/routeDefinition.ts";
import { mapContractRoutes } from "../contract/traversal.ts";
import { mountPrefix, resolveRoutePath } from "../contract/path.ts";
import {
	type ClientFetchOptions,
	type ClientHeaders,
	type FetchArgs,
	type FetchLike,
	executeRequest,
} from "./request.ts";
import { readResponse } from "./response.ts";
import type {
	ClientRouteError,
	DefinedClientResponse,
} from "../contract/response.ts";
import type { ClientPromise } from "./safe.ts";

/** The client function that calls one route. */
export type ClientRouteValue<
	E extends RouteDefinition = RouteDefinition,
	TClientHeaders extends ClientHeaders = Record<never, string>,
> =
	// The conditional always matches. It keeps editors from displaying this
	// alias instead of the function type, which a type alias cannot flatten.
	E extends RouteDefinition
		? (
				...args: FetchArgs<E, TClientHeaders>
			) => ClientPromise<DefinedClientResponse<E>, ClientRouteError<E> | Error>
		: never;

/**
 * The type of a whole client.
 *
 * @see {@link https://better-rest.dev/docs/client/fetch-client#type-helpers}
 */
export type ClientFor<
	T extends Contract = Contract,
	TClientHeaders extends ClientHeaders = Record<never, string>,
> = T extends { readonly "~betterrest": infer TRoute extends RouteDefinition }
	? ClientRouteValue<TRoute, TClientHeaders>
	: {
			[K in keyof T]: T[K] extends Contract
				? ClientFor<T[K], TClientHeaders>
				: never;
		};

/**
 * Options of `createClient()`.
 *
 * @see {@link https://better-rest.dev/docs/client/fetch-client#client-options}
 */
export type CreateClientOptions<
	TClientHeaders extends ClientHeaders = Record<never, string>,
> = {
	/**
	 * The server's origin, such as `https://api.example.com`, without a path.
	 * Defaults to the page's origin in browsers. Required elsewhere.
	 */
	origin?: string;
	/** The path the routes are served under, the same as the server's. */
	mountPath?: AbsolutePath;
	/**
	 * Sends each request, such as to add logging, retries or a timeout around
	 * `fetch`. Defaults to the global `fetch`.
	 */
	fetch?: FetchLike;
	/** Fetch options for every request. Per-call options override them. */
	fetchOptions?: ClientFetchOptions;
	/**
	 * Headers added to every request: values, promises, or functions called for
	 * each request. A route header that these always set becomes optional in
	 * calls.
	 */
	headers?: TClientHeaders;
};

// A path belongs in `mountPath`, so it throws.
const toOrigin = (origin: string) => {
	const url = new URL(origin);
	if (url.pathname !== "/" || url.search || url.hash) {
		throw new TypeError(
			`The client \`origin\` "${origin}" must not have a path. Pass the path as \`mountPath\`.`,
		);
	}
	return url.origin;
};

/**
 * Creates a typed fetch client whose shape mirrors a contract.
 *
 * @see {@link https://better-rest.dev/docs/client/fetch-client}
 */
export function createClient<
	TContract extends Contract,
	const TClientHeaders extends ClientHeaders = Record<never, string>,
>(
	contract: TContract,
	options: CreateClientOptions<TClientHeaders> = {},
): ClientFor<TContract, TClientHeaders> {
	const requestOptions = {
		...options,
		origin: options.origin === undefined ? undefined : toOrigin(options.origin),
		mountPath: mountPrefix(options.mountPath),
	};

	return mapContractRoutes(contract, (node, routePath) => {
		const resolvedRoute = {
			...node,
			path: resolveRoutePath(node, routePath),
		} as CalledRoute;
		return async (...args: FetchArgs) => {
			const headers: Record<string, unknown> | undefined = args[0]?.headers;
			const lastEventId = headers?.["last-event-id"];
			return readResponse(
				await executeRequest(resolvedRoute, args[0], requestOptions),
				lastEventId === undefined ? undefined : String(lastEventId),
			);
		};
	}) as ClientFor<TContract, TClientHeaders>;
}
