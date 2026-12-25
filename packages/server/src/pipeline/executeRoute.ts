import {
	contentTypeFor,
	isAsyncIterable,
	normalizeMediaType,
} from "@better-rest/core/body";
import type {
	ResponseDefinition,
	RouteDefinition,
} from "@better-rest/core/contract";
import { isUncheckedSchema } from "@better-rest/core/standard-schema";
import type { RuntimeRouteHandler } from "../builder/routeBuilder.types.ts";
import type { RuntimeImplementation } from "../routing/match.ts";
import {
	type RequestSegments,
	validateRequestSegments,
	validateResponse,
	validateResponseStreamChunks,
} from "./validation.ts";
import {
	invokeWithMiddleware,
	toMiddlewareResponse,
} from "../builder/middleware.ts";
import { isResponseEnvelope, respond, type RespondOptions } from "./respond.ts";
import { fromRawEnvelope } from "./rawResponse.ts";
import type { SseOptions } from "./sse.ts";
import { isThenable, type MaybePromise } from "@better-rest/core/utils";
import type { CreateRouteHandlersOptions } from "./handleOptions.ts";

export type RouteRequest = RequestSegments & { context?: object };

export type RouteResult = {
	status: number;
	headers?: Record<string, unknown>;
	cookies?: readonly string[];
	body?:
		| { value: unknown; contentType: string }
		// Sent as Server-Sent Events.
		| { stream: AsyncIterable<unknown>; sse?: SseOptions };
};

const getResponseSchema = (
	route: RouteDefinition,
	status: number,
): ResponseDefinition => {
	const response = route.responses[status];
	if (!response) {
		throw new Error(
			`Route response for "${route.method} ${route.path}" returned status ${status}, which it does not define.`,
		);
	}

	return response;
};

const contentTypeOf = (headers: Record<string, unknown> | undefined) => {
	const contentType = headers?.["content-type"];
	return typeof contentType === "string" ? contentType : undefined;
};

const normalizeDefinedResponse = (
	implementation: RuntimeImplementation,
	envelope: RespondOptions | undefined,
	body: unknown,
	status: number,
	{ disableResponseValidation, sse }: CreateRouteHandlersOptions,
): MaybePromise<RouteResult> => {
	const schema = getResponseSchema(implementation.route, status);
	const toResult = (
		headers: Record<string, unknown> | undefined,
		value: unknown,
	): RouteResult => {
		const cookies = envelope?.cookies;
		if (schema.sse) {
			const stream = value as AsyncIterable<unknown>;
			return {
				status,
				headers,
				cookies,
				body: {
					// A stream is validated as it's read.
					stream:
						disableResponseValidation || isUncheckedSchema(schema.sse)
							? stream
							: validateResponseStreamChunks(stream, schema.sse),
					sse: { ...sse, ...envelope?.sse },
				},
			};
		}
		if (!schema.body || value === undefined) {
			return { status, headers, cookies };
		}
		// The validated headers, which are also the ones sent, select the format.
		const contentType = contentTypeFor(value, contentTypeOf(headers));
		return { status, headers, cookies, body: { value, contentType } };
	};
	if (disableResponseValidation) return toResult(envelope?.headers, body);
	const valid = validateResponse(schema, envelope?.headers, body);
	return isThenable(valid)
		? valid.then((response) => toResult(response.headers, response.body))
		: toResult(valid.headers, valid.body);
};

// Errors are thrown, so inferred statuses are successful.
const assertImplicitStatus = (status: number) => {
	if (!Number.isInteger(status) || status < 200 || status > 299) {
		throw new Error(
			`Inferred response status "${status}" must be from 200 to 299.`,
		);
	}
};

// Async iterables are SSE streams unless a `content-type` header sends them
// as plain chunks. A `ReadableStream` is sent as it is.
const isEventStream = (
	body: unknown,
	contentType: string | undefined,
): body is AsyncIterable<unknown> =>
	isAsyncIterable(body) &&
	!(body instanceof ReadableStream) &&
	(contentType === undefined ||
		normalizeMediaType(contentType) === "text/event-stream");

const normalizeImplicitResponse = (
	envelope: RespondOptions | undefined,
	body: unknown,
	sse: SseOptions | undefined,
): RouteResult => {
	const status = envelope?.status ?? 200;
	assertImplicitStatus(status);
	const headers = envelope?.headers;
	const cookies = envelope?.cookies;
	// `undefined` has no JSON representation, so it is sent without a body.
	if (body === undefined) return { status, headers, cookies };
	// Node would send it as an empty response, and Fetch fails.
	if (status === 204 || status === 205) {
		throw new Error(`Inferred response status "${status}" can't have a body.`);
	}
	const declared = contentTypeOf(headers);
	return {
		status,
		headers,
		cookies,
		body: isEventStream(body, declared)
			? { stream: body, sse: { ...sse, ...envelope?.sse } }
			: { value: body, contentType: contentTypeFor(body, declared) },
	};
};

export const normalizeHandlerResult = (
	implementation: RuntimeImplementation,
	handlerResult: unknown,
	options: CreateRouteHandlersOptions,
): MaybePromise<RouteResult | Response> => {
	if (handlerResult instanceof Response) return handlerResult;
	const envelope = isResponseEnvelope(handlerResult)
		? handlerResult
		: undefined;
	const body = envelope ? envelope.body : handlerResult;
	// After middleware, a `Response` body is sent with the envelope's other fields.
	if (body instanceof Response) {
		return fromRawEnvelope(envelope as Parameters<typeof fromRawEnvelope>[0]);
	}
	const { defaultStatus } = implementation;
	if (defaultStatus === undefined) {
		return normalizeImplicitResponse(envelope, body, options.sse);
	}
	// Types only allow plain bodies on routes with a single defined status, and
	// a missing `respond()` status on its only or 200 status.
	return normalizeDefinedResponse(
		implementation,
		envelope,
		body,
		envelope?.status ?? defaultStatus,
		options,
	);
};

const emptyContext = Object.freeze({});

const reject = (error: unknown) => Promise.reject<never>(error);

const normalizeResult = (
	implementation: RuntimeImplementation,
	result: unknown,
	options: CreateRouteHandlersOptions,
) =>
	normalizeHandlerResult(
		implementation,
		implementation.middleware?.length ? toMiddlewareResponse(result) : result,
		options,
	);

const runHandler = <TCaught>(
	implementation: RuntimeImplementation,
	request: RouteRequest,
	options: CreateRouteHandlersOptions,
	catchError: (error: unknown) => MaybePromise<TCaught>,
): MaybePromise<RouteResult | Response | TCaught> => {
	let result: MaybePromise<unknown>;
	try {
		result = invokeWithMiddleware(
			implementation.middleware,
			implementation.handler as RuntimeRouteHandler,
			{
				body: request.body,
				query: request.query,
				params: request.params,
				headers: request.headers,
				context: request.context ?? emptyContext,
				route: implementation.route,
				errors: implementation.errorFactories,
				respond,
			},
			implementation.defaultStatus ?? 200,
		);
	} catch (error) {
		return catchError(error);
	}
	return isThenable(result)
		? result.then((value) => normalizeResult(implementation, value, options))
		: normalizeResult(implementation, result, options);
};

// Validates the request, runs the middleware and handler, and validates what
// they return. `catchError` receives what a synchronous handler throws, once its
// middleware has seen it. Everything else throws or rejects.
export const executeRoute = <TCaught = never>(
	implementation: RuntimeImplementation,
	request: RouteRequest,
	options: CreateRouteHandlersOptions = {},
	headersValidated = false,
	catchError: (error: unknown) => MaybePromise<TCaught> = reject,
): MaybePromise<RouteResult | Response | TCaught> => {
	const { requestSchemas } = implementation;
	if (!requestSchemas || options.disableRequestValidation) {
		return runHandler(implementation, request, options, catchError);
	}
	// Replaces the segments in `request` with their validated values.
	const validated = validateRequestSegments(
		requestSchemas,
		request,
		headersValidated,
	);
	return isThenable(validated)
		? validated.then(() =>
				runHandler(implementation, request, options, catchError),
			)
		: runHandler(implementation, request, options, catchError);
};
