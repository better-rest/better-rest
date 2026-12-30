import {
	isAsyncIterable,
	isJsonBody,
	normalizeMediaType,
} from "@better-rest/core/body";
import { eventStreamType, toBodyInit } from "../pipeline/response.ts";
import type { JsonValue, ToolContent, ToolResult } from "./toolsFromRoutes.ts";

type ResponseParts = {
	headers: Record<string, unknown>;
	body: unknown;
};

const headerOf = (headers: Record<string, unknown>, name: string) => {
	const value = headers[name];
	return typeof value === "string" ? value : undefined;
};

// What HTTP sends as bytes. A stream is of strings or bytes, such as a Node
// stream of a file.
const isBytes = (value: unknown) =>
	typeof value === "string" ||
	value instanceof Blob ||
	value instanceof ArrayBuffer ||
	ArrayBuffer.isView(value) ||
	isAsyncIterable(value);

// `filename*` holds a percent-encoded UTF-8 name, and wins over `filename`.
const filenameOf = (disposition: string | undefined) => {
	if (!disposition) return;
	const encoded = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(disposition);
	if (encoded) {
		try {
			return decodeURIComponent(encoded[1]!.trim());
		} catch {
			// A malformed name falls back to `filename`.
		}
	}
	const plain = /filename\s*=\s*(?:"((?:\\.|[^"])*)"|([^;]+))/i.exec(
		disposition,
	);
	return plain?.[1]?.replace(/\\(.)/g, "$1") ?? plain?.[2]?.trim();
};

// Runtimes without `toBase64()`, such as Node 24, use `btoa()`, which is slower.
// The chunks keep the number of arguments under the engine's limit.
const encodeBase64 = (bytes: Uint8Array & { toBase64?: () => string }) => {
	if (bytes.toBase64) return bytes.toBase64();
	let binary = "";
	for (let start = 0; start < bytes.length; start += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
	}
	return btoa(binary);
};

const toContent = async (
	body: unknown,
	mediaType: string,
	uri: string,
): Promise<ToolContent> => {
	const blob = await new Response(toBodyInit(body)).blob();
	// As over HTTP, a text body, or one without a type, arrives as a string.
	if (mediaType === "" || mediaType.startsWith("text/")) {
		const text = await blob.text();
		return mediaType === "" || mediaType === "text/plain"
			? { type: "text", text }
			: { type: "resource", resource: { uri, mimeType: mediaType, text } };
	}
	const data = encodeBase64(new Uint8Array(await blob.arrayBuffer()));
	if (mediaType.startsWith("image/")) {
		return { type: "image", data, mimeType: mediaType };
	}
	if (mediaType.startsWith("audio/")) {
		return { type: "audio", data, mimeType: mediaType };
	}
	return {
		type: "resource",
		resource: {
			uri,
			mimeType: mediaType || "application/octet-stream",
			blob: data,
		},
	};
};

const toJsonResult = (body: unknown): ToolResult => {
	const text = JSON.stringify(body);
	if (text === undefined) {
		throw new TypeError("The route returned a body that JSON can't encode.");
	}
	// The JSON form, so a value with `toJSON()`, such as a `Date`, is what it
	// serializes to.
	const json = JSON.parse(text) as JsonValue;
	return {
		// A string without JSON quotes, which models read better.
		content: [{ type: "text", text: typeof json === "string" ? json : text }],
		structuredContent: json,
	};
};

// `name` names a resource whose response gives no file name.
export const toToolResult = async (
	{ headers, body }: ResponseParts,
	name: string,
): Promise<ToolResult> => {
	if (body === undefined) return { content: [] };
	const contentType = headerOf(headers, "content-type") ?? "";
	const mediaType = normalizeMediaType(contentType);
	// Events are many results, and a tool returns one. Any other stream is a
	// body that arrives in pieces, so it's read to its end.
	if (mediaType === eventStreamType) {
		throw new TypeError("The route returned events, which tools can't send.");
	}
	if (isJsonBody(body, contentType)) return toJsonResult(body);
	if (!isBytes(body)) {
		throw new TypeError("The route returned a body tools can't send.");
	}
	const filename =
		filenameOf(headerOf(headers, "content-disposition")) ??
		(body instanceof File && body.name !== "" ? body.name : name);
	const uri = `file:///${encodeURIComponent(filename)}`;
	return { content: [await toContent(body, mediaType, uri)] };
};
