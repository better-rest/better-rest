import type {
	AbsolutePath,
	DefaultMeta,
	RouteDefinition,
} from "../contract/routeDefinition.ts";

/** The route an interceptor receives. A route may not set every `meta` key. */
export type InterceptedRoute = RouteDefinition & {
	path: AbsolutePath;
	meta?: Partial<DefaultMeta>;
};

// Only a full contract sets more than the method and path.
export type CalledRoute = Pick<InterceptedRoute, "method" | "path"> &
	Partial<InterceptedRoute>;

/**
 * A function that runs around each request a client sends, such as for logging,
 * retries or refreshing credentials.
 *
 * @remarks `next()` can be called more than once. A body can only be sent once,
 * so clone a request with a body before each send except the last. Interceptors
 * run before the response is read, so they see error responses too.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/fetch-client#interceptors}
 */
export type ClientInterceptor = (args: {
	/** The request to send, with the call's signal. */
	request: Request;
	/** Sends the request, or another one you pass. */
	next: (request?: Request) => Promise<Response>;
	/**
	 * The called route's definition. With an extracted contract, it has only the
	 * method and path.
	 */
	route: CalledRoute;
}) => Response | Promise<Response>;

/**
 * Types a client interceptor, and returns it unchanged.
 *
 * @example
 * ```ts
 * const logging = clientInterceptor(async ({ request, next }) => {
 * 	const response = await next();
 * 	console.log(request.method, request.url, response.status);
 * 	return response;
 * });
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/client/fetch-client#interceptors}
 */
export function clientInterceptor(
	interceptor: ClientInterceptor,
): ClientInterceptor {
	return interceptor;
}

export const intercept = (
	interceptors: readonly ClientInterceptor[],
	route: CalledRoute,
	request: Request,
	send: (request: Request) => Promise<Response>,
): Promise<Response> => {
	const run = async (index: number, current: Request): Promise<Response> => {
		const interceptor = interceptors[index];
		if (!interceptor) return send(current);
		return interceptor({
			request: current,
			next: (next = current) => run(index + 1, next),
			route,
		});
	};
	return run(0, request);
};
