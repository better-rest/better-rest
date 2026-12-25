import { isThenable, type MaybePromise } from "@better-rest/core/utils";
import { toRawEnvelope } from "../pipeline/rawResponse.ts";
import { isResponseEnvelope, respond } from "../pipeline/respond.ts";
import type { RuntimeRouteHandler } from "./routeBuilder.types.ts";

type NextOptions = { context?: object };

// Any response object is accepted, such as one restored from a cache, and
// branded so later steps read it as a response rather than a body.
export const toMiddlewareResponse = (result: unknown): unknown => {
	if (isResponseEnvelope(result)) return result;
	const { body, ...options } = result as { body?: unknown };
	return respond(body, options);
};

// Middleware receives the handler result as an envelope with its status set.
const toResponse = (result: unknown, status: number): unknown => {
	if (result instanceof Response) return toRawEnvelope(result);
	if (!isResponseEnvelope(result)) return respond(result, { status });
	return result.status === undefined ? { ...result, status } : result;
};

type HandlerRequest = Readonly<
	Record<"body" | "query" | "params" | "headers" | "route" | "errors", unknown>
> & { readonly context: object; readonly respond: typeof respond };

// The first middleware's result is returned as it is, so that the caller converts
// it with `toMiddlewareResponse()` where it already waits for the result.
export const invokeWithMiddleware = (
	middleware: readonly RuntimeRouteHandler[] | undefined,
	handler: RuntimeRouteHandler,
	request: HandlerRequest,
	defaultStatus: number,
): MaybePromise<unknown> => {
	if (!middleware?.length) return handler(request);
	// Listed in each call below, which is faster than spreading `request`.
	const { body, query, params, headers, route, errors } = request;
	const dispatch = (index: number, context: object): MaybePromise<unknown> => {
		const callback = middleware[index];
		if (!callback) {
			const result = handler({
				body,
				query,
				params,
				headers,
				context,
				route,
				errors,
				respond,
			});
			return isThenable(result)
				? result.then((value) => toResponse(value, defaultStatus))
				: toResponse(result, defaultStatus);
		}
		const next = (options?: NextOptions): MaybePromise<unknown> => {
			const injected = options?.context;
			return dispatch(
				index + 1,
				injected ? { ...context, ...injected } : context,
			);
		};
		const result = callback({
			body,
			query,
			params,
			headers,
			context,
			route,
			errors,
			respond,
			next,
		});
		if (index === 0) return result;
		return isThenable(result)
			? result.then(toMiddlewareResponse)
			: toMiddlewareResponse(result);
	};
	return dispatch(0, request.context);
};
