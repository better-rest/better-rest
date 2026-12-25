import type { MaybePromise } from "@better-rest/core/utils";
import type { OutgoingHttpHeaders, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { RouteResult } from "../pipeline/executeRoute.ts";
import { cancelBody, toHeadResponse } from "../pipeline/headResponse.ts";
import { fromFetchResponse } from "../pipeline/rawResponse.ts";
import {
	serializeResult,
	type SerializedHttpResponse,
} from "../pipeline/serializeResponse.ts";

// Sends each body as a Fetch `Response` would. The content type is already in
// the headers, except for `FormData`, whose multipart boundary Fetch generates.

const toBytes = (body: ArrayBuffer | ArrayBufferView): Uint8Array =>
	ArrayBuffer.isView(body)
		? Buffer.from(body.buffer, body.byteOffset, body.byteLength)
		: Buffer.from(body);

const writeBytes = (
	response: ServerResponse,
	status: number,
	headers: OutgoingHttpHeaders,
	bytes: string | Uint8Array,
) => {
	headers["content-length"] =
		typeof bytes === "string" ? Buffer.byteLength(bytes) : bytes.byteLength;
	response.writeHead(status, headers);
	response.end(bytes);
};

const writeStream = async (
	response: ServerResponse,
	status: number,
	headers: OutgoingHttpHeaders,
	stream: AsyncIterable<unknown>,
) => {
	response.writeHead(status, headers);
	// Streams such as server-sent events may not write for a while, so the
	// client receives the headers first.
	response.flushHeaders();
	try {
		// With a web stream, `pipeline()` only notices that the client left at the
		// next chunk. It destroys a Node stream at once, which cancels the web stream.
		await pipeline(
			stream instanceof ReadableStream
				? Readable.fromWeb(stream as NodeReadableStream)
				: stream,
			response,
		);
	} catch (error) {
		// A client that disconnects ends the pipeline early, which is not a failure.
		// If the stream then throws too, the pipeline fails with both errors.
		const errors: NodeJS.ErrnoException[] =
			error instanceof AggregateError ? error.errors : [error];
		const isClosed = (cause: NodeJS.ErrnoException) =>
			cause.code === "ERR_STREAM_PREMATURE_CLOSE";
		if (!errors.some(isClosed)) throw error;
		const failure = errors.find(
			(cause) => !isClosed(cause) && cause.name !== "AbortError",
		);
		if (failure) throw failure;
	}
};

// Asynchronous only for streams and `HEAD`.
export const writeNodeResponse = (
	response: ServerResponse,
	parts: SerializedHttpResponse,
): MaybePromise<void> =>
	response.req.method === "HEAD"
		? toHeadResponse(parts).then((head) => writeParts(response, head))
		: writeParts(response, parts);

const writeParts = (
	response: ServerResponse,
	{ status, headers, body }: SerializedHttpResponse,
): MaybePromise<void> => {
	if (response.destroyed) return cancelBody(body);
	if (body === null) {
		response.writeHead(status, headers);
		response.end();
		return;
	}
	if (typeof body === "string") {
		return writeBytes(response, status, headers, body);
	}
	if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
		return writeBytes(response, status, headers, toBytes(body));
	}
	if (body instanceof URLSearchParams) {
		return writeBytes(response, status, headers, body.toString());
	}
	if (body instanceof Blob) {
		return writeStream(
			response,
			status,
			{ ...headers, "content-length": body.size },
			body.stream(),
		);
	}
	if (body instanceof FormData) {
		const encoded = new Response(body);
		return writeStream(
			response,
			status,
			{ ...headers, "content-type": encoded.headers.get("content-type")! },
			encoded.body!,
		);
	}
	// Every other body is a stream, so a new kind of body is a type error here.
	return writeStream(
		response,
		status,
		headers,
		body satisfies AsyncIterable<unknown>,
	);
};

export const writeNodeResult = (
	result: RouteResult | Response,
	response: ServerResponse,
): MaybePromise<void> =>
	writeNodeResponse(
		response,
		result instanceof Response
			? fromFetchResponse(result)
			: serializeResult(result),
	);
