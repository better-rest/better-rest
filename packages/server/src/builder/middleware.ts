import { isThenable, type MaybePromise } from "@better-rest/core/utils";
import type { RequestSegments } from "../pipeline/validation.ts";
import { toRawEnvelope } from "../pipeline/rawResponse.ts";
import { isResponseEnvelope, respond } from "../pipeline/respond.ts";
import type { RuntimeImplementation } from "../routing/match.ts";
import type { HttpRequest } from "./httpRequest.ts";

type NextOptions = { context?: object };

// Middleware receives the handler result as an envelope with its status set.
const toResponse = (result: unknown, status: number): unknown => {
	if (result instanceof Response) return toRawEnvelope(result);
	if (!isResponseEnvelope(result)) return respond(result, { status });
	return result.status === undefined ? { ...result, status } : result;
};

export const runHandler = (
	{ route, handler, errorFactories: errors }: RuntimeImplementation,
	{ body, query, params, headers }: RequestSegments,
	request: HttpRequest,
	context: object,
): unknown =>
	handler({
		body,
		query,
		params,
		headers,
		request,
		context,
		route,
		errors,
		respond,
	});

// Runs the guards in order, and returns the context with what they add.
export const runGuards = (
	{ route, guards, errorFactories: errors }: RuntimeImplementation,
	request: HttpRequest,
	initialContext: object,
): MaybePromise<object> => {
	if (guards.length === 0) return initialContext;
	const run = (index: number, context: object): MaybePromise<object> => {
		const guard = guards[index];
		if (!guard) return context;
		const proceed = (result: unknown) => {
			const added = (result as { context?: object } | undefined)?.context;
			return run(index + 1, added ? { ...context, ...added } : context);
		};
		const result = guard({ request, context, route, errors });
		return isThenable(result) ? result.then(proceed) : proceed(result);
	};
	return run(0, initialContext);
};

export const runWithMiddleware = (
	implementation: RuntimeImplementation,
	input: RequestSegments,
	request: HttpRequest,
	initialContext: object,
): MaybePromise<unknown> => {
	const {
		route,
		middleware,
		errorFactories: errors,
		defaultStatus = 200,
	} = implementation;
	const { body, query, params, headers } = input;

	const run = (index: number, context: object): MaybePromise<unknown> => {
		const callback = middleware[index];
		if (callback) {
			return callback({
				body,
				query,
				params,
				headers,
				request,
				context,
				route,
				errors,
				respond,
				next: (options?: NextOptions) =>
					run(
						index + 1,
						options?.context ? { ...context, ...options.context } : context,
					),
			});
		}
		const result = runHandler(implementation, input, request, context);
		return isThenable(result)
			? result.then((value) => toResponse(value, defaultStatus))
			: toResponse(result, defaultStatus);
	};
	return run(0, initialContext);
};
