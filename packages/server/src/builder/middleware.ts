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

// Runs the middleware and the handler, and reads the input between the
// middleware before validation and the rest.
export const runWithMiddleware = (
	implementation: RuntimeImplementation,
	request: HttpRequest,
	initialContext: object,
	readInput: () => MaybePromise<RequestSegments>,
): MaybePromise<unknown> => {
	const {
		route,
		middleware,
		validateAt,
		errorFactories: errors,
		defaultStatus = 200,
	} = implementation;
	// A body can be read once, so a repeated `next()` reuses the input.
	let input: MaybePromise<RequestSegments> | undefined;

	const run = (index: number, context: object): MaybePromise<unknown> => {
		const callback = middleware[index];
		const next = (options?: NextOptions) =>
			run(
				index + 1,
				options?.context ? { ...context, ...options.context } : context,
			);
		if (callback && index < validateAt) {
			return callback({ request, context, route, errors, respond, next });
		}
		input ??= readInput();
		if (isThenable(input)) {
			return input.then((value) => {
				input = value;
				return run(index, context);
			});
		}
		if (callback) {
			const { body, query, params, headers } = input;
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
				next,
			});
		}
		const result = runHandler(implementation, input, request, context);
		return isThenable(result)
			? result.then((value) => toResponse(value, defaultStatus))
			: toResponse(result, defaultStatus);
	};
	return run(0, initialContext);
};
