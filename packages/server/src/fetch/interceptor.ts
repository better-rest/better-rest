import type { InterceptedRoute, RouteError } from "@better-rest/core";
import { normalizeMediaType } from "@better-rest/core/body";
import type { MaybePromise } from "@better-rest/core/utils";
import { asRouteError } from "../pipeline/asRouteError.ts";
import { InternalServerError } from "../pipeline/errors.ts";
import { errorBody } from "../pipeline/serializeHttpRouteResult.ts";
import { serializeFetchResult } from "./response.ts";

/**
 * A function that runs around every request a Fetch app serves, such as for
 * CORS, logging or rate limiting.
 *
 * @remarks It runs after the route is matched and before the request is
 * validated, for unmatched requests too, but not for static routes. `next()`
 * resolves when the response starts, before a streamed body is sent, and
 * rejects with any error thrown after the interceptor. Return a `Response`
 * without calling `next()` to answer the request yourself, or throw to send an
 * error.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/interceptors}
 */
export type Interceptor = (args: {
	request: Request;
	/** The matched route's definition, or `undefined` when none matches. */
	route: InterceptedRoute | undefined;
	/**
	 * What the runtime passed after the request, such as Cloudflare Workers'
	 * `env`. Untyped: `const [env] = args as [Env]`.
	 */
	args: readonly unknown[];
	/**
	 * Runs the later interceptors and the route. Pass a request to continue with
	 * it instead, keeping its URL and method.
	 */
	next: (request?: Request) => MaybePromise<Response>;
}) => MaybePromise<Response>;

/**
 * Types an interceptor, and returns it unchanged.
 *
 * @example
 * ```ts
 * const Forbidden = routeError("FORBIDDEN", { status: 403 });
 *
 * const apiKey = interceptor(({ request, next }) => {
 * 	if (request.headers.get("x-api-key") !== env.API_KEY) throw new Forbidden();
 * 	return next();
 * });
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/server/interceptors}
 */
export function interceptor(interceptor: Interceptor): Interceptor {
	return interceptor;
}

export const intercept = (
	interceptors: readonly Interceptor[],
	request: Request,
	route: InterceptedRoute | undefined,
	args: readonly unknown[],
	handle: (request: Request) => MaybePromise<Response>,
): MaybePromise<Response> => {
	const run = (index: number, current: Request): MaybePromise<Response> => {
		const interceptor = interceptors[index];
		// `next()` rejects instead of throwing, so interceptors handle one kind of
		// error.
		try {
			if (!interceptor) return handle(current);
			return interceptor({
				request: current,
				route,
				args,
				next: (next = current) => run(index + 1, next),
			});
		} catch (error) {
			return Promise.reject(error);
		}
	};
	return run(0, request);
};

/**
 * Turns a thrown value into the response the app would send: a `RouteError` as
 * its error response, and anything else as `INTERNAL_SERVER_ERROR`.
 *
 * @remarks Catch errors with it in an interceptor, and the interceptors before
 * that one see the response, such as to add CORS headers.
 *
 * @example
 * ```ts
 * createApp(routes, {
 * 	interceptors: [
 * 		cors, // receives error responses too
 * 		interceptor(async ({ next }) => {
 * 			try {
 * 				return await next();
 * 			} catch (error) {
 * 				return errorResponse(error);
 * 			}
 * 		}),
 * 		onError((error) => logger.error(error)),
 * 	],
 * });
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/server/interceptors#errors-and-order}
 */
export function errorResponse(error: unknown): Response {
	try {
		return serializeError(asRouteError(error));
	} catch (cause) {
		// An error JSON can't encode, such as with a bigint in its data, is a
		// server bug.
		return serializeError(new InternalServerError({ cause }));
	}
}

const serializeError = (error: RouteError) =>
	serializeFetchResult({
		status: error.status,
		headers: error.headers as Record<string, unknown>,
		cookies: error.cookies,
		body: { value: errorBody(error), contentType: "application/json" },
	});

// Wrapping a body turns it into a stream the runtime reads chunk by chunk,
// which costs buffered bodies their fast path, so only SSE streams are wrapped.
const isEventStream = (response: Response) =>
	normalizeMediaType(response.headers.get("content-type")) ===
	"text/event-stream";

/**
 * Creates an interceptor that calls `callback` with every error thrown after
 * it, then rethrows the error. It also reports Server-Sent Events streams that
 * fail after the response started.
 *
 * @remarks List it after an interceptor that turns errors into responses, such
 * as with {@link errorResponse}. Other bodies that fail while streaming aren't
 * reported.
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
 * @see {@link https://better-rest.vercel.app/docs/server/interceptors#report-errors}
 */
export function onError(
	callback: (
		error: unknown,
		args: Parameters<Interceptor>[0],
	) => void | Promise<void>,
): Interceptor {
	const watchEventStream = (
		response: Response,
		args: Parameters<Interceptor>[0],
	): Response => {
		// Reading `body` first would create a stream for a buffered body on Bun.
		if (!isEventStream(response) || !response.body) return response;
		const reader = response.body.getReader();
		const body = new ReadableStream<Uint8Array>({
			async pull(controller) {
				let chunk: Awaited<ReturnType<typeof reader.read>>;
				try {
					chunk = await reader.read();
				} catch (error) {
					controller.error(error);
					await callback(error, args);
					return;
				}
				if (chunk.done) controller.close();
				else controller.enqueue(chunk.value);
			},
			cancel: (reason) => reader.cancel(reason),
		});
		return new Response(body, response);
	};
	return (args) => {
		const watch = (response: Response) => watchEventStream(response, args);
		const response = args.next();
		return response instanceof Promise
			? response.then(watch, async (error) => {
					await callback(error, args);
					throw error;
				})
			: watch(response);
	};
}
