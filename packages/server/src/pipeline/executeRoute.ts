import { contentTypeFor, isAsyncIterable } from "@better-rest/core/body";
import { hasNoBody } from "@better-rest/core/contract";
import type {
	RuntimeImplementation,
	RuntimeResponse,
} from "../routing/match.ts";
import {
	type RequestSegments,
	type ResponseParts,
	validateResponse,
	validateResponseStreamChunks,
} from "./validation.ts";
import type { HttpRequest } from "../builder/httpRequest.ts";
import {
	runGuards,
	runHandler,
	runWithMiddleware,
} from "../builder/middleware.ts";
import {
	isResponseEnvelope,
	type RespondOptions,
	type ResponseEnvelope,
} from "./respond.ts";
import { fromRawEnvelope } from "./rawResponse.ts";
import type { SseOptions } from "./sse.ts";
import { isThenable, type MaybePromise } from "@better-rest/core/utils";
import type { AppOptions } from "../app/serveRoutes.ts";
import { isEventStreamType } from "./response.ts";

export type PipelineOptions = Pick<
	AppOptions,
	"disableRequestValidation" | "disableResponseValidation" | "sse"
>;

export type RouteResult = {
	status: number;
	headers?: Record<string, unknown>;
	cookies?: readonly string[];
	body?:
		| { value: unknown; contentType: string }
		// Sent as Server-Sent Events.
		| { stream: AsyncIterable<unknown>; sse?: SseOptions };
};

const contentTypeOf = (headers: Record<string, unknown> | undefined) => {
	const contentType = headers?.["content-type"];
	return typeof contentType === "string" ? contentType : undefined;
};

const toDefinedResult = (
	{ isSse, hasBody, schemas }: RuntimeResponse,
	envelope: RespondOptions | undefined,
	status: number,
	headers: Record<string, unknown> | undefined,
	value: unknown,
	{ disableResponseValidation, sse }: PipelineOptions,
): RouteResult => {
	const cookies = envelope?.cookies;
	if (isSse) {
		const stream = value as AsyncIterable<unknown>;
		return {
			status,
			headers,
			cookies,
			body: {
				// A stream is validated as it's read.
				stream:
					disableResponseValidation || !schemas?.sse
						? stream
						: validateResponseStreamChunks(stream, schemas.sse),
				sse: { ...sse, ...envelope?.sse },
			},
		};
	}
	if (!hasBody || value === undefined) return { status, headers, cookies };
	// The validated headers, which are also the ones sent, select the format.
	const contentType = contentTypeFor(value, contentTypeOf(headers));
	return { status, headers, cookies, body: { value, contentType } };
};

const normalizeDefinedResponse = (
	{ route, responses }: RuntimeImplementation,
	envelope: RespondOptions | undefined,
	body: unknown,
	status: number,
	options: PipelineOptions,
): MaybePromise<RouteResult> => {
	const response = responses[status];
	if (!response) {
		throw new TypeError(
			`Route response for "${route.method} ${route.path}" returned status ${status}, which it does not define.`,
		);
	}
	const headers = envelope?.headers;
	if (!response.schemas || options.disableResponseValidation) {
		return toDefinedResult(response, envelope, status, headers, body, options);
	}
	const toResult = (valid: ResponseParts) =>
		toDefinedResult(
			response,
			envelope,
			status,
			valid.headers,
			valid.body,
			options,
		);
	const valid = validateResponse(response.schemas, headers, body);
	return isThenable(valid) ? valid.then(toResult) : toResult(valid);
};

// Async iterables are SSE streams unless a `content-type` header sends them
// as plain chunks. A `ReadableStream` is sent as it is.
export const isEventStream = (
	body: unknown,
	contentType: string | undefined,
): body is AsyncIterable<unknown> =>
	isAsyncIterable(body) &&
	!(body instanceof ReadableStream) &&
	(contentType === undefined || isEventStreamType(contentType));

const normalizeImplicitResponse = (
	envelope: RespondOptions | undefined,
	body: unknown,
	sse: SseOptions | undefined,
): RouteResult => {
	const status = envelope?.status ?? 200;
	if (!Number.isInteger(status) || status < 200 || status > 599) {
		throw new RangeError(
			`Inferred response status "${status}" must be from 200 to 599.`,
		);
	}
	// `new Response()` rejects it with a less helpful error.
	if (body !== undefined && hasNoBody(status)) {
		throw new TypeError(
			`Inferred response status "${status}" can't have a body.`,
		);
	}
	return toImplicitResult(status, envelope, body, sse);
};

// What a body becomes without a definition.
export const toImplicitResult = (
	status: number,
	{ headers, cookies, sse }: RespondOptions = {},
	body: unknown,
	appSse: SseOptions | undefined,
): RouteResult => {
	// `undefined` has no JSON representation, so it is sent without a body.
	if (body === undefined) return { status, headers, cookies };
	const declared = contentTypeOf(headers);
	return {
		status,
		headers,
		cookies,
		body: isEventStream(body, declared)
			? { stream: body, sse: { ...appSse, ...sse } }
			: { value: body, contentType: contentTypeFor(body, declared) },
	};
};

const normalizeHandlerResult = (
	implementation: RuntimeImplementation,
	handlerResult: unknown,
	options: PipelineOptions,
): MaybePromise<RouteResult | Response> => {
	if (handlerResult instanceof Response) return handlerResult;
	// Middleware always returns a response, never a body.
	const envelope =
		implementation.middleware.length > 0 || isResponseEnvelope(handlerResult)
			? (handlerResult as ResponseEnvelope<unknown, RespondOptions>)
			: undefined;
	const body = envelope ? envelope.body : handlerResult;
	// After middleware, a `Response` body is sent with the envelope's other fields.
	if (body instanceof Response) {
		return fromRawEnvelope({ ...envelope, body: body.body });
	}
	const { defaultStatus } = implementation;
	if (defaultStatus === undefined) {
		return normalizeImplicitResponse(envelope, body, options.sse);
	}
	// Types only allow a plain body, or `respond()` without a status, for the
	// route's only status or 200.
	return normalizeDefinedResponse(
		implementation,
		envelope,
		body,
		envelope?.status ?? defaultStatus,
		options,
	);
};

const emptyContext = Object.freeze({});

const handleInput = (
	implementation: RuntimeImplementation,
	request: HttpRequest,
	context: object,
	input: RequestSegments,
	options: PipelineOptions,
): MaybePromise<RouteResult | Response> => {
	const result =
		implementation.middleware.length > 0
			? runWithMiddleware(implementation, input, request, context)
			: runHandler(implementation, input, request, context);
	return isThenable(result)
		? result.then((value) =>
				normalizeHandlerResult(implementation, value, options),
			)
		: normalizeHandlerResult(implementation, result, options);
};

const runRoute = (
	implementation: RuntimeImplementation,
	request: HttpRequest,
	context: object,
	readInput: () => MaybePromise<RequestSegments>,
	options: PipelineOptions,
): MaybePromise<RouteResult | Response> => {
	const input = readInput();
	return isThenable(input)
		? input.then((value) =>
				handleInput(implementation, request, context, value, options),
			)
		: handleInput(implementation, request, context, input, options);
};

// Runs a route, and validates what it returns. Each step runs synchronously when
// it can, which avoids microtask hops, so it checks for a promise instead of
// awaiting, and creates a closure only to wait for one.
export const executeRoute = (
	implementation: RuntimeImplementation,
	request: HttpRequest,
	initialContext: object = emptyContext,
	readInput: () => MaybePromise<RequestSegments>,
	options: PipelineOptions = {},
): MaybePromise<RouteResult | Response> => {
	const context = runGuards(implementation, request, initialContext);
	return isThenable(context)
		? context.then((value) =>
				runRoute(implementation, request, value, readInput, options),
			)
		: runRoute(implementation, request, context, readInput, options);
};
