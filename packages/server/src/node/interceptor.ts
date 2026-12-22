import type { InterceptedRoute } from "@better-rest/core";
import type { MaybePromise } from "@better-rest/core/utils";
import type { IncomingMessage, ServerResponse } from "node:http";
import { serializeError } from "../pipeline/serializeResponse.ts";
import { writeNodeResponse } from "./response.ts";

/**
 * A function that runs around every request a Node app serves, such as for
 * CORS, logging or rate limiting.
 *
 * @remarks It runs after the route is matched and before the request is
 * validated, for unmatched requests too, but not for static routes. Headers set
 * before `next()` are sent with every response, errors included. `next()`
 * resolves once the response is written, and rejects with any error thrown
 * after the interceptor, also when a stream fails after it started. To answer
 * the request yourself, write the response and don't call `next()`.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/interceptors#node}
 */
export type NodeInterceptor = (args: {
	request: IncomingMessage;
	response: ServerResponse;
	/** The matched route's definition, or `undefined` when none matches. */
	route: InterceptedRoute | undefined;
	/** Runs the later interceptors and the route. */
	next: () => MaybePromise<void>;
}) => MaybePromise<void>;

/**
 * Types a Node interceptor, and returns it unchanged.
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

export const intercept = (
	interceptors: readonly NodeInterceptor[],
	request: IncomingMessage,
	response: ServerResponse,
	route: InterceptedRoute | undefined,
	handle: () => MaybePromise<void>,
): MaybePromise<void> => {
	const run = (index: number): MaybePromise<void> => {
		const interceptor = interceptors[index];
		// `next()` rejects instead of throwing, so interceptors handle one kind of
		// error.
		try {
			if (!interceptor) return handle();
			return interceptor({
				request,
				response,
				route,
				next: () => run(index + 1),
			});
		} catch (error) {
			return Promise.reject(error);
		}
	};
	return run(0);
};

/**
 * Writes the response the app would send for a thrown value: a `RouteError` as
 * its error response, and anything else as `INTERNAL_SERVER_ERROR`.
 *
 * @remarks A response that already started can't change, so check
 * `response.headersSent` first.
 *
 * @example
 * ```ts
 * const sendErrors = interceptor(async ({ response, next }) => {
 * 	try {
 * 		await next();
 * 	} catch (error) {
 * 		if (response.headersSent) throw error;
 * 		await writeErrorResponse(response, error);
 * 	}
 * });
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/server/interceptors#node}
 */
export async function writeErrorResponse(
	response: ServerResponse,
	error: unknown,
): Promise<void> {
	try {
		await writeNodeResponse(response, serializeError(error));
	} catch (cause) {
		if (response.headersSent) throw cause;
		// An error that can't be sent, such as with a bigint in its data or a header
		// Node rejects, is a server bug.
		await writeNodeResponse(response, serializeError(cause));
	}
}

/**
 * Creates an interceptor that calls `callback` with every error thrown after
 * it, then rethrows the error. It also reports bodies that fail while
 * streaming.
 *
 * @remarks List it after an interceptor that turns errors into responses, such
 * as with {@link writeErrorResponse}.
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
	return (args) => {
		const written = args.next();
		if (!(written instanceof Promise)) return;
		return written.catch(async (error: unknown) => {
			await callback(error, args);
			throw error;
		});
	};
}
