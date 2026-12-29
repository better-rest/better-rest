import {
	encodeBody,
	isAsyncIterable,
	isJsonBody,
	normalizeMediaType,
	type BodyValue,
} from "@better-rest/core/body";
import type { RouteError } from "@better-rest/core";
import { isThenable } from "@better-rest/core/utils";
import type { RouteResult } from "./executeRoute.ts";
import { frameSseStream } from "./sse.ts";

export const eventStreamType = "text/event-stream";

export const isEventStreamType = (contentType: unknown): boolean =>
	typeof contentType === "string" &&
	normalizeMediaType(contentType) === eventStreamType;

const encodeChunks = async function* (
	body: AsyncIterable<unknown>,
): AsyncIterableIterator<unknown> {
	const encoder = new TextEncoder();
	for await (const chunk of body) {
		yield typeof chunk === "string" ? encoder.encode(chunk) : chunk;
	}
};

// Fetch refuses to create a response with a body for these.
export const hasNoBody = (status: number) =>
	status === 204 || status === 205 || status === 304;

type EncodedBody = { data: BodyValue; contentType: string };

// A route's result, ready to send.
export type EncodedResult = Omit<RouteResult, "body"> & {
	body?: EncodedBody | EventStreamBody;
};

type EventStreamBody = Extract<RouteResult["body"], { stream: unknown }>;

export type Sent = EncodedResult | Response;

// Encodes a response before app middleware or the runtime gets it, so a body that
// can't be encoded is an error response to both. `call()` and tools use the value
// as it is.
export const encodeResult = (result: RouteResult | Response): Sent => {
	if (result instanceof Response) return result;
	const { status, headers, cookies, body } = result;
	if (!body || "stream" in body) return { status, headers, cookies, body };
	const { value, contentType } = body;
	const data = encodeBody(value, contentType);
	return { status, headers, cookies, body: { data, contentType } };
};

const isBun = "Bun" in globalThis;

type DirectController = { write(chunk: unknown): unknown; close(): void };

// Bun writes the chunks of a `direct` stream without queueing them, which is
// faster than `ReadableStream.from`. It takes strings, so they aren't encoded.
const toDirectStream = (body: AsyncIterable<unknown>) => {
	const iterator = body[Symbol.asyncIterator]();
	return new ReadableStream({
		type: "direct",
		async pull(controller: DirectController) {
			for (let next = await iterator.next(); !next.done;) {
				// A promise means the client hasn't taken the last chunk yet.
				const written = controller.write(next.value);
				if (isThenable(written)) await written;
				next = await iterator.next();
			}
			controller.close();
		},
		// Returned, so Bun handles the rejection when the generator's cleanup fails.
		cancel: () => iterator.return?.(),
	} as unknown as ConstructorParameters<typeof ReadableStream>[0]);
};

type BodyInit = ConstructorParameters<typeof Response>[0];

// Views may be of a `SharedArrayBuffer`, which `BodyInit` omits.
export const toBodyInit = (value: unknown): BodyInit => {
	if (!isAsyncIterable(value) || value instanceof ReadableStream) {
		return value as BodyInit;
	}
	return (
		isBun ? toDirectStream(value) : ReadableStream.from(encodeChunks(value))
	) as BodyInit;
};

// Setting headers on a `Response` costs less than creating it with them, on Bun
// and Node. Bun is also faster without options.
const createResponse = (body: BodyInit, status: number) =>
	status === 200 ? new Response(body) : new Response(body, { status });

const createBodyResponse = (
	{ data, contentType }: EncodedBody,
	status: number,
): Response => {
	const response = createResponse(toBodyInit(data), status);
	// The runtime sets the type of `FormData`, with the boundary it generates. It
	// also adds `text/plain` to a string itself, which is faster on Bun. Bun adds
	// it when it sends the response, so `headers` doesn't have it, and never for
	// an empty string, which the client would then read as no body.
	const isTyped =
		data instanceof FormData ||
		(data && typeof data === "string" && contentType === "text/plain");
	if (!isTyped) response.headers.set("content-type", contentType);
	return response;
};

const createEventStreamResponse = (
	{ stream, sse }: EventStreamBody,
	status: number,
): Response => {
	const response = createResponse(
		toBodyInit(frameSseStream(stream, sse)),
		status,
	);
	response.headers.set("content-type", eventStreamType);
	// Keeps proxies from caching or buffering the stream, unless the handler sets
	// its own.
	response.headers.set("cache-control", "no-cache");
	return response;
};

// Calls `add` with each header, except the content type of the body. The cookies
// replace a `set-cookie` in `headers`.
export const addHeaders = (
	{ headers, cookies, body }: Omit<EncodedResult, "status">,
	add: (name: string, value: string) => void,
) => {
	for (const key in headers) {
		const name = key.toLowerCase();
		const value = headers[key];
		if (value === undefined || (body && name === "content-type")) continue;
		if (cookies?.length && name === "set-cookie") continue;
		add(name, String(value));
	}
	for (const cookie of cookies ?? []) add("set-cookie", cookie);
};

// Like `addHeaders`, but faster on Bun. `Headers` ignores the case of names, so
// they aren't lowercased.
const setHeaders = (
	response: Response,
	{
		headers,
		cookies,
		body,
	}: Omit<EncodedResult, "status" | "body"> & { body?: unknown },
): Response => {
	for (const name in headers) {
		const value = headers[name];
		if (value === undefined || (body && name === "content-type")) continue;
		if (cookies?.length && name === "set-cookie") continue;
		response.headers.set(name, String(value));
	}
	if (cookies)
		for (const cookie of cookies) response.headers.append("set-cookie", cookie);
	return response;
};

export const toResponse = (result: Sent): Response => {
	if (result instanceof Response) return result;
	const { status, body } = result;
	const response = !body
		? createResponse(null, status)
		: "stream" in body
			? createEventStreamResponse(body, status)
			: createBodyResponse(body, status);
	return setHeaders(response, result);
};

// `Response.json()` is faster than encoding first on Bun, but slower on Node. It
// throws for the same values. App middleware needs the encoded body, so this is
// only for responses it doesn't get.
export const toUnencodedResponse = (
	result: RouteResult | Response,
): Response => {
	if (!isBun || result instanceof Response || !result.body)
		return toResponse(encodeResult(result));
	const { status, body } = result;
	if (
		"stream" in body ||
		body.contentType !== "application/json" ||
		!isJsonBody(body.value, body.contentType)
	) {
		return toResponse(encodeResult(result));
	}
	const response =
		status === 200
			? Response.json(body.value)
			: Response.json(body.value, { status });
	return setHeaders(response, result);
};

export const toErrorResult = (error: RouteError): Sent => {
	const { status, headers, cookies, code, message, data } = error;
	return encodeResult({
		status,
		headers: headers as Record<string, unknown> | undefined,
		cookies,
		// JSON leaves out `data` when it's undefined.
		body: { value: { code, message, data }, contentType: "application/json" },
	});
};
