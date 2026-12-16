import type { IncomingBody } from "@better-rest/core/body";
import type { IncomingMessage, ServerResponse } from "node:http";
import { bodyAlreadyRead, type RequestReader } from "../pipeline/dispatch.ts";

// A body is present only when framed by content-length or transfer-encoding.
const hasBody = (request: IncomingMessage) =>
	request.method !== "GET" &&
	request.method !== "HEAD" &&
	(request.headers["transfer-encoding"] !== undefined ||
		Number(request.headers["content-length"]) > 0);

export const createRequestSignal = (response: ServerResponse): AbortSignal => {
	const controller = new AbortController();
	const close = () => !response.writableFinished && controller.abort();
	if (response.closed) close();
	else response.once("close", close);
	return controller.signal;
};

// Express removes the mount path from `req.url` and keeps the full request
// target in `originalUrl`.
export const readRequestTarget = (request: IncomingMessage) =>
	(request as IncomingMessage & { originalUrl?: string }).originalUrl ??
	request.url ??
	"/";

const emptyBuffer = Buffer.alloc(0);

const readBuffer = (request: IncomingMessage) =>
	new Promise<Buffer>((resolve, reject) => {
		const chunks: Buffer[] = [];
		request.on("data", (chunk: Buffer) => chunks.push(chunk));
		request.once("end", () =>
			resolve(chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks)),
		);
		request.once("error", reject);
	});

const utf8Bom = 0xfeff;

// Like Fetch `text()`, which drops a byte order mark.
const decodeText = (bytes: Buffer): string => {
	const text = bytes.toString("utf8");
	return text.charCodeAt(0) === utf8Bom ? text.slice(1) : text;
};

// A class keeps the methods on the prototype, so a request allocates one
// object.
class NodeBody implements IncomingBody {
	#request: IncomingMessage;
	#contentType: string;

	constructor(request: IncomingMessage, contentType: string) {
		this.#request = request;
		this.#contentType = contentType;
	}

	#read(): Promise<Buffer> {
		return hasBody(this.#request)
			? readBuffer(this.#request)
			: Promise.resolve(emptyBuffer);
	}

	async text(): Promise<string> {
		return decodeText(await this.#read());
	}

	async json(): Promise<unknown> {
		return JSON.parse(decodeText(await this.#read()));
	}

	async blob(): Promise<Blob> {
		return new Blob([(await this.#read()) as Uint8Array<ArrayBuffer>], {
			type: this.#contentType,
		});
	}

	// The content type carries the multipart boundary.
	async formData(): Promise<FormData> {
		return new Response((await this.#read()) as Uint8Array<ArrayBuffer>, {
			headers: { "content-type": this.#contentType },
		}).formData();
	}
}

const readNodeBody = (request: IncomingMessage, contentType: string) => {
	if (request.readableDidRead || request.readableEnded) {
		throw bodyAlreadyRead();
	}
	return new NodeBody(request, contentType);
};

// Node joins repeated headers itself, except `set-cookie`, which is an array.
const readNodeHeaders = (request: IncomingMessage) => {
	const headers: Record<string, string> = {};
	const values = request.headers;
	for (const name in values) {
		const value = values[name];
		if (value !== undefined) {
			headers[name] = typeof value === "string" ? value : value.join(", ");
		}
	}
	return headers;
};

export const nodeRequestReader: RequestReader<IncomingMessage> = {
	url: readRequestTarget,
	contentType: (request) => request.headers["content-type"] ?? "",
	headers: readNodeHeaders,
	body: readNodeBody,
};
