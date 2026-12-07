import type { InterceptedRoute } from "@better-rest/core";
import type { IncomingMessage, ServerResponse } from "node:http";
import { asRouteError } from "../pipeline/asRouteError.ts";
import { serializeRouteErrorParts } from "../pipeline/serializeHttpRouteResult.ts";
import { writeNodeResponse } from "./response.ts";

/**
 * A function that runs around everything a Node app does for a request. Use
 * it for work before the route runs or on every response, such as API key
 * checks, logging, or CORS headers and preflights.
 *
 * @remarks It runs for every request, including ones that match no route,
 * except requests that a `.static()` route serves. `next()` continues with
 * the app, and resolves once the response is written, including streams. It
 * rejects with every error thrown after the interceptor, including stream
 * failures. A `RouteError`, such as a validation failure or `NOT_FOUND`,
 * arrives with the status, `data` and headers it's sent with, and any other
 * value unchanged. Throw to send an error.
 *
 * Headers set on `response` before `next()` are sent with every response. To
 * answer the request yourself, write the response and skip `next()`. The app
 * writes the errors that reach it with {@link writeErrorResponse}, or closes
 * the connection if the response already started. Finishing without writing
 * a response is an error.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/interceptors#node}
 */
export type NodeInterceptor = (args: {
	request: IncomingMessage;
	response: ServerResponse;
	/**
	 * The matched route's definition, with its path without the mount path and
	 * its `meta`, or `undefined` when no route matches the request.
	 */
	route: InterceptedRoute | undefined;
	/**
	 * Handles the request with the later interceptors and the app. Rejects
	 * with every error thrown after this interceptor.
	 */
	next: () => Promise<void>;
}) => void | Promise<void>;

/**
 * Types a Node interceptor for the Node `createApp`'s `interceptors` option.
 * Returns the function unchanged.
 *
 * @example
 * ```ts
 * const Forbidden = routeError("FORBIDDEN", { status: 403 });
 *
 * const apiKey = interceptor(({ request, next }) => {
 * 	if (request.headers["x-api-key"] !== env.API_KEY) throw new Forbidden();
 * 	return next();
 * });
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/server/interceptors#node}
 */
export function interceptor(interceptor: NodeInterceptor): NodeInterceptor {
	return interceptor;
}

/** Handles a request through the interceptors in order, the first outermost. */
export const intercept = (
	interceptors: readonly NodeInterceptor[],
	request: IncomingMessage,
	response: ServerResponse,
	route: InterceptedRoute | undefined,
	handle: () => Promise<void>,
): Promise<void> => {
	const run = async (index: number): Promise<void> => {
		const interceptor = interceptors[index];
		if (!interceptor) return handle();
		return interceptor({
			request,
			response,
			route,
			next: () => run(index + 1),
		});
	};
	return run(0);
};

/**
 * Writes the response the app sends for a thrown value: a `RouteError` with
 * its status and headers and a JSON `{ code, message, data? }` body, and
 * anything else as an `INTERNAL_SERVER_ERROR` with the value as `cause`.
 * Clients decode it as a `RouteError`.
 *
 * @remarks Catch errors with it in an interceptor, and the interceptors before
 * that one receive responses instead of errors. A `RouteError` thrown outside
 * a route is sent with its own status, `data` and headers, without
 * validation. A response that already started can't become an error
 * response, so check `response.headersSent` first.
 *
 * @example
 * ```ts
 * const sendErrors = interceptor(({ response, next }) =>
 * 	next().catch((error) => {
 * 		if (response.headersSent) throw error;
 * 		return writeErrorResponse(response, error);
 * 	}),
 * );
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/server/interceptors#node}
 */
export function writeErrorResponse(
	response: ServerResponse,
	error: unknown,
): Promise<void> {
	return writeNodeResponse(
		response,
		serializeRouteErrorParts(asRouteError(error)),
	);
}

/**
 * Creates an interceptor that calls `callback` with every error thrown after
 * it, stream failures included, then rethrows the error.
 *
 * @remarks An interceptor listed before one that turns errors into responses,
 * such as with {@link writeErrorResponse}, receives no errors, so list
 * `onError()` after it.
 *
 * @example
 * ```ts
 * createApp(routes, {
 * 	interceptors: [
 * 		onError((error, { request }) => logger.error(error, request.url)),
 * 	],
 * });
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/server/interceptors#node}
 */
export function onError(
	callback: (
		error: unknown,
		args: Parameters<NodeInterceptor>[0],
	) => void | Promise<void>,
): NodeInterceptor {
	return async (args) => {
		try {
			await args.next();
		} catch (error) {
			await callback(error, args);
			throw error;
		}
	};
}
