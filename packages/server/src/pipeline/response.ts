import {
	encodeBody,
	isAsyncIterable,
	isJsonBody,
	normalizeMediaType,
} from "@better-rest/core/body";
import { isThenable } from "@better-rest/core/utils";
import { asRouteError } from "./errors.ts";
import type { RouteResult } from "./executeRoute.ts";
import { frameSseStream, type ReportError } from "./sse.ts";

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
	{ value, contentType }: { value: unknown; contentType: string },
	status: number,
): Response => {
	// The runtime adds `text/plain` to a string itself, which is faster on Bun.
	// Bun adds it when it sends the response, so `headers` doesn't have it, and
	// never for an empty string, which the client would then read as no body.
	if (value && typeof value === "string" && contentType === "text/plain") {
		return createResponse(value, status);
	}
	// `Response.json` is faster than `JSON.stringify` on Bun, but slower on Node.
	if (isBun && isJsonBody(value, contentType)) {
		const response =
			status === 200 ? Response.json(value) : Response.json(value, { status });
		if (contentType !== "application/json") {
			response.headers.set("content-type", contentType);
		}
		return response;
	}
	const response = createResponse(
		toBodyInit(encodeBody(value, contentType)),
		status,
	);
	// The runtime sets the type of `FormData`, with the boundary it generates.
	if (!(value instanceof FormData)) {
		response.headers.set("content-type", contentType);
	}
	return response;
};

const createEventStreamResponse = (
	{ stream, sse }: Extract<RouteResult["body"], { stream: unknown }>,
	status: number,
	report: ReportError | undefined,
): Response => {
	const response = createResponse(
		toBodyInit(frameSseStream(stream, sse, report)),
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
	{ headers, cookies, body }: RouteResult,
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

export const toResponse = (
	result: RouteResult | Response,
	report?: ReportError,
): Response => {
	if (result instanceof Response) return result;
	const { status, body } = result;
	const response = !body
		? createResponse(null, status)
		: "stream" in body
			? createEventStreamResponse(body, status, report)
			: createBodyResponse(body, status);
	addHeaders(result, (name, value) => {
		if (name === "set-cookie") response.headers.append(name, value);
		else response.headers.set(name, value);
	});
	return response;
};

export const toErrorResult = (error: unknown): RouteResult => {
	const { status, headers, cookies, code, message, data } = asRouteError(error);
	return {
		status,
		headers: headers as Record<string, unknown> | undefined,
		cookies,
		// JSON leaves out `data` when it's undefined.
		body: { value: { code, message, data }, contentType: "application/json" },
	};
};
