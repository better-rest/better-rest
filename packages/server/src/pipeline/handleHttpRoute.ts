import {
	contentTypeFor,
	isAsyncIterable,
	normalizeMediaType,
} from "@better-rest/core/body";
import type {
	ResponseDefinition,
	RouteDefinition,
} from "@better-rest/core/contract";
import type { RuntimeRouteHandler } from "../builder/routeBuilder.types.ts";
import type { RuntimeImplementation } from "../routing/match.ts";
import {
	type RequestSegments,
	validateRequestSegments,
	validateResponseValue,
	validateResponseHeaders,
	validateResponseStreamChunks,
} from "./validation.ts";
import { invokeWithMiddleware } from "../builder/middleware.ts";
import { isResponseEnvelope, respond, type RespondOptions } from "./respond.ts";
import { fromRawEnvelope } from "./rawResponse.ts";
import { sseBody, type SseOptions } from "./sse.ts";
import type { MaybePromise } from "@better-rest/core/utils";
import { mapMaybePromise } from "./maybePromise.ts";
import type { CreateRouteHandlersOptions } from "./handleOptions.ts";

export type RouteRequest = RequestSegments & {
	signal: AbortSignal;
	context?: object;
};

type ValidationOptions = Pick<
	CreateRouteHandlersOptions,
	"disableRequestValidation" | "disableResponseValidation"
>;

type ResponseHeaderFields = {
	headers?: Record<string, unknown>;
	cookies?: readonly string[];
};

export type RouteResult = ResponseHeaderFields & {
	status: number;
	body?:
		| { value: unknown; contentType: string }
		| { stream: AsyncIterable<unknown>; sse?: RespondOptions["sse"] };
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

// The validated headers, which are also the ones sent, select the format.
const withBody = (
	status: number,
	headers: RouteResult["headers"],
	cookies: RouteResult["cookies"],
	value: unknown,
): RouteResult => ({
	status,
	headers,
	cookies,
	body: { value, contentType: contentTypeFor(value, contentTypeOf(headers)) },
});

const normalizeResponseResult = (
	implementation: RuntimeImplementation,
	status: number,
	envelope: RespondOptions | undefined,
	body: unknown,
	disableValidation: boolean,
): MaybePromise<RouteResult> => {
	const schema = getResponseSchema(implementation.route, status);
	const cookies = envelope?.cookies;
	const headers = disableValidation
		? envelope?.headers
		: validateResponseHeaders(schema.headers, envelope?.headers);

	if (schema.sse) {
		const stream = {
			stream: disableValidation
				? (body as AsyncIterable<unknown>)
				: validateResponseStreamChunks(
						body as AsyncIterable<unknown>,
						schema.sse,
					),
			sse: envelope?.sse,
		};
		return mapMaybePromise(headers, (validated) => ({
			status,
			headers: validated,
			cookies,
			body: stream,
		}));
	}
	if (!schema.body) {
		return mapMaybePromise(headers, (validated) => ({
			status,
			headers: validated,
			cookies,
		}));
	}

	const value = disableValidation
		? body
		: validateResponseValue(schema.body, body, "body");
	if (headers instanceof Promise || value instanceof Promise) {
		return Promise.all([headers, value]).then(([validated, validValue]) =>
			withBody(status, validated, cookies, validValue),
		);
	}
	return withBody(status, headers, cookies, value);
};

export type HttpRouteResult = ResponseHeaderFields & {
	status: number;
	body?:
		| { value: unknown; contentType: string }
		| { events: AsyncIterable<string> };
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
const toImplicitBody = (
	body: unknown,
	contentType: string | undefined,
	sse: RespondOptions["sse"],
): NonNullable<RouteResult["body"]> =>
	isAsyncIterable(body) &&
	!(body instanceof ReadableStream) &&
	(contentType === undefined ||
		normalizeMediaType(contentType) === "text/event-stream")
		? { stream: body, sse }
		: { value: body, contentType: contentTypeFor(body, contentType) };

const normalizeImplicitResponse = (
	envelope: RespondOptions | undefined,
	body: unknown,
): RouteResult => {
	const status = envelope?.status ?? 200;
	assertImplicitStatus(status);
	const headers = envelope?.headers;
	const cookies = envelope?.cookies;
	// `undefined` has no JSON representation, so it is sent without a body.
	if (body === undefined) return { status, headers, cookies };
	return {
		status,
		headers,
		cookies,
		body: toImplicitBody(body, contentTypeOf(headers), envelope?.sse),
	};
};

export const normalizeHandlerResult = (
	implementation: RuntimeImplementation,
	handlerResult: unknown,
	disableResponseValidation: boolean,
): MaybePromise<RouteResult> => {
	const envelope = isResponseEnvelope(handlerResult)
		? handlerResult
		: undefined;
	const body = envelope ? envelope.body : handlerResult;
	const { defaultStatus } = implementation;
	if (defaultStatus === undefined) {
		return normalizeImplicitResponse(envelope, body);
	}
	// Types only allow plain bodies on routes with a single defined status, and
	// a missing `respond()` status on its only or 200 status.
	return normalizeResponseResult(
		implementation,
		envelope?.status ?? defaultStatus,
		envelope,
		body,
		disableResponseValidation,
	);
};

const emptyContext = Object.freeze({});

// Validation replaces the request's segments with their validated values.
export function executeRoute(
	implementation: RuntimeImplementation,
	request: RouteRequest,
	options: ValidationOptions = {},
	headersValidated = false,
): MaybePromise<RouteResult | Response> {
	const validated = options.disableRequestValidation
		? request
		: (validateRequestSegments(
				implementation.route,
				request,
				headersValidated,
			) as MaybePromise<RouteRequest>);
	return validated instanceof Promise
		? validated.then((segments) =>
				runHandler(implementation, segments, options),
			)
		: runHandler(implementation, validated, options);
}

const runHandler = (
	implementation: RuntimeImplementation,
	request: RouteRequest,
	options: ValidationOptions,
): MaybePromise<RouteResult | Response> => {
	const result = invokeRoute(implementation, request);
	return result instanceof Promise
		? result.then((value) => toRouteResult(implementation, value, options))
		: toRouteResult(implementation, result, options);
};

const invokeRoute = (
	implementation: RuntimeImplementation,
	request: RouteRequest,
): MaybePromise<unknown> => {
	const { route } = implementation;
	// A handler's error rejects here rather than in the dispatch, since V8
	// makes throwing through more frames slower.
	try {
		return invokeWithMiddleware(
			implementation.middleware,
			implementation.handler as RuntimeRouteHandler,
			{
				body: request.body,
				query: request.query,
				params: request.params,
				headers: request.headers,
				context: request.context ?? emptyContext,
				signal: request.signal,
				route,
				errors: implementation.errorFactories,
				respond,
			},
			implementation.defaultStatus ?? 200,
		);
	} catch (error) {
		return Promise.reject(error);
	}
};

const toRouteResult = (
	implementation: RuntimeImplementation,
	result: unknown,
	options: ValidationOptions,
): MaybePromise<RouteResult | Response> => {
	if (result instanceof Response) return result;
	// After middleware, a `Response` body is sent with the envelope's other fields.
	if (isResponseEnvelope(result) && result.body instanceof Response) {
		return fromRawEnvelope(result as Parameters<typeof fromRawEnvelope>[0]);
	}
	return normalizeHandlerResult(
		implementation,
		result,
		options.disableResponseValidation ?? false,
	);
};

export const toHttpRouteResult = (
	result: RouteResult | Response,
	sse: SseOptions | undefined,
): HttpRouteResult | Response => {
	if (result instanceof Response) return result;
	const { status, headers, cookies, body } = result;
	if (!body || !("stream" in body)) return result as HttpRouteResult;
	return {
		status,
		headers,
		cookies,
		body: sseBody(body.stream, {
			...sse,
			...body.sse,
		}),
	};
};
