import { isAsyncIterable, type BodyValue } from "@better-rest/core/body";
import type { OutgoingHttpHeaders, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import {
	addHeaders,
	eventStreamType,
	type Sent,
} from "../pipeline/response.ts";
import { frameSseStream } from "../pipeline/sse.ts";

const pipeStream = async (
	response: ServerResponse,
	stream: AsyncIterable<unknown>,
) => {
	try {
		// With a web stream, `pipeline()` only notices that the client left at the
		// next chunk. It destroys a Node stream at once, which cancels the web stream.
		await pipeline(
			stream instanceof ReadableStream
				? Readable.fromWeb(stream as NodeReadableStream)
				: stream,
			response,
		);
	} catch {
		// The stream failed or the client left, and the response is closed.
	}
};

// Not async, so headers that Node rejects throw before the response starts.
const writeStream = (
	response: ServerResponse,
	status: number,
	headers: OutgoingHttpHeaders,
	stream: AsyncIterable<unknown>,
): void | Promise<void> => {
	response.writeHead(status, headers);
	// A stream may not send for a while, so the client receives the headers first.
	response.flushHeaders();
	// The client may have left while the handler ran.
	if (response.req.method === "HEAD" || response.destroyed) {
		if (stream instanceof ReadableStream) stream.cancel().catch(() => {});
		response.end();
		return;
	}
	return pipeStream(response, stream);
};

// Sends each body as a Fetch `Response` would.
const writeBody = (
	response: ServerResponse,
	status: number,
	headers: OutgoingHttpHeaders,
	body: BodyValue | null,
): void | Promise<void> => {
	// `writeHead()` replaces what a framework set, such as a session cookie.
	for (const name of ["set-cookie", "vary"]) {
		const earlier = headers[name] && response.getHeader(name);
		if (earlier) headers[name] = [earlier, headers[name]].flat().map(String);
	}
	if (body instanceof Blob) {
		headers["content-length"] = body.size;
		return writeStream(response, status, headers, body.stream());
	}
	if (body instanceof FormData || body instanceof URLSearchParams) {
		const encoded = new Response(body);
		// It has the boundary that Fetch generates.
		if (body instanceof FormData) {
			headers["content-type"] = encoded.headers.get("content-type")!;
		}
		return writeStream(response, status, headers, encoded.body!);
	}
	if (isAsyncIterable(body)) {
		return writeStream(response, status, headers, body);
	}
	if (body === null) {
		response.writeHead(status, headers);
		response.end();
		return;
	}
	const bytes =
		typeof body === "string"
			? body
			: ArrayBuffer.isView(body)
				? Buffer.from(body.buffer, body.byteOffset, body.byteLength)
				: Buffer.from(body);
	headers["content-length"] = Buffer.byteLength(bytes);
	response.writeHead(status, headers);
	response.end(bytes);
};

export const writeResult = (
	result: Sent,
	response: ServerResponse,
): void | Promise<void> => {
	// Such as by a framework's timeout.
	if (response.headersSent) return;
	if (result instanceof Response) {
		const headers: OutgoingHttpHeaders = Object.fromEntries(result.headers);
		const cookies = result.headers.getSetCookie();
		if (cookies.length) headers["set-cookie"] = cookies;
		return writeBody(response, result.status, headers, result.body);
	}
	const { status, body } = result;
	const headers: OutgoingHttpHeaders = {};
	addHeaders(result, (name, value) => {
		if (name !== "set-cookie") headers[name] = value;
		else ((headers[name] ??= []) as string[]).push(value);
	});
	if (!body) return writeBody(response, status, headers, null);
	if ("stream" in body) {
		headers["content-type"] = eventStreamType;
		// Keeps proxies from caching or buffering the stream.
		headers["cache-control"] ??= "no-cache";
		const stream = frameSseStream(body.stream, body.sse);
		return writeBody(response, status, headers, stream);
	}
	headers["content-type"] = body.contentType;
	return writeBody(response, status, headers, body.data);
};
