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
import { allMaybePromise, mapMaybePromise } from "./maybePromise.ts";

type ExecuteRouteOptions = {
	request: RequestSegments;
	signal: AbortSignal;
	headersValidated?: boolean;
	context?: object;
	disableRequestValidation?: boolean;
	disableResponseValidation?: boolean;
};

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

type DefinedResponseEnvelope = ResponseHeaderFields & {
	status: number;
	body?: unknown;
	sse?: RespondOptions["sse"];
};

const contentTypeOf = (headers: Record<string, unknown> | undefined) => {
	const contentType = headers?.["content-type"];
	return typeof contentType === "string" ? contentType : undefined;
};

const normalizeResponseResult = (
	implementation: RuntimeImplementation,
	result: DefinedResponseEnvelope,
	disableValidation: boolean,
): MaybePromise<RouteResult> => {
	const schema = getResponseSchema(implementation.route, result.status);
	const withHeaders = (headers: RouteResult["headers"]) => ({
		status: result.status,
		headers,
		cookies: result.cookies,
	});
	const validatedHeaders = disableValidation
		? result.headers
		: validateResponseHeaders(schema.headers, result.headers);

	if (schema.sse) {
		const body = result.body as AsyncIterable<unknown>;
		const items = schema.sse;
		return mapMaybePromise(validatedHeaders, (headers) => ({
			...withHeaders(headers),
			body: {
				stream: disableValidation
					? body
					: validateResponseStreamChunks(body, items),
				sse: result.sse,
			},
		}));
	}
	if (!schema.body) return mapMaybePromise(validatedHeaders, withHeaders);

	const validatedValue = disableValidation
		? result.body
		: validateResponseValue(schema.body, result.body, "body");
	// The validated headers, which are also the ones sent, select the format.
	return mapMaybePromise(
		allMaybePromise([validatedHeaders, validatedValue]),
		([headers, value]) => ({
			...withHeaders(headers),
			body: {
				value,
				contentType: contentTypeFor(value, contentTypeOf(headers)),
			},
		}),
	);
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

const toEnvelope = (result: unknown): RespondOptions & { body?: unknown } =>
	isResponseEnvelope(result) ? result : { body: result };

const normalizeImplicitResponse = (result: unknown): RouteResult => {
	const { status = 200, body, headers, cookies, sse } = toEnvelope(result);
	assertImplicitStatus(status);
	// `undefined` has no JSON representation, so it is sent without a body.
	if (body === undefined) return { status, headers, cookies };
	return {
		status,
		headers,
		cookies,
		body: toImplicitBody(body, contentTypeOf(headers), sse),
	};
};

export const normalizeHandlerResult = (
	implementation: RuntimeImplementation,
	handlerResult: unknown,
	disableResponseValidation: boolean,
): MaybePromise<RouteResult> => {
	const { defaultStatus } = implementation;
	if (defaultStatus === undefined) {
		return normalizeImplicitResponse(handlerResult);
	}

	// Types only allow plain bodies on routes with a single defined status, and
	// a missing `respond()` status on its only or 200 status.
	const { status = defaultStatus, ...result } = toEnvelope(handlerResult);
	return normalizeResponseResult(
		implementation,
		{ status, ...result },
		disableResponseValidation,
	);
};

const emptyContext = Object.freeze({});

export function executeRoute(
	implementation: RuntimeImplementation,
	options: ExecuteRouteOptions,
): MaybePromise<RouteResult | Response> {
	const request = options.disableRequestValidation
		? options.request
		: validateRequestSegments(
				implementation.route,
				options.request,
				options.headersValidated,
			);
	return mapMaybePromise(request, (segments) =>
		mapMaybePromise(invokeRoute(implementation, segments, options), (result) =>
			toRouteResult(implementation, result, options),
		),
	);
}

const invokeRoute = (
	implementation: RuntimeImplementation,
	request: Partial<Record<keyof RequestSegments, unknown>>,
	options: ExecuteRouteOptions,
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
				context: options.context ?? emptyContext,
				signal: options.signal,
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
	options: ExecuteRouteOptions,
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
