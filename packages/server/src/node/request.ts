import type { IncomingBody } from "@better-rest/core/body";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import type { TLSSocket } from "node:tls";
import type { HttpRequestHead } from "../builder/httpRequest.ts";
import {
	bodyAlreadyRead,
	type RequestReader,
} from "../pipeline/requestHandler.ts";

// A body is present only when framed by content-length or transfer-encoding.
const hasBody = (request: IncomingMessage) =>
	request.method !== "GET" &&
	request.method !== "HEAD" &&
	(request.headers["transfer-encoding"] !== undefined ||
		Number(request.headers["content-length"]) > 0);

// Frameworks like Express can remove the mount path from `url`, and keep the full
// one in `originalUrl`.
const readTarget = (request: IncomingMessage) =>
	(request as IncomingMessage & { originalUrl?: string }).originalUrl ??
	request.url ??
	"/";

const emptyBuffer = Buffer.alloc(0);

const readBuffer = (request: IncomingMessage) =>
	new Promise<Buffer>((resolve, reject) => {
		// A client that has left ended the request, which emits nothing more.
		if (request.destroyed) {
			reject(request.errored ?? new Error("The client disconnected."));
			return;
		}
		const chunks: Buffer[] = [];
		request.on("data", (chunk: Buffer) => chunks.push(chunk));
		request.once("end", () =>
			resolve(chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks)),
		);
		request.once("error", reject);
	});

async function* readChunks(request: IncomingMessage) {
	try {
		// Stopping early otherwise closes the connection before the response is sent.
		yield* request.iterator({ destroyOnReturn: false });
	} finally {
		// The connection's next request comes after the rest of this body.
		request.resume();
	}
}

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

const wasRead = (request: IncomingMessage) =>
	request.readableDidRead || request.readableEnded;

// Node joins repeated headers itself, except `set-cookie`, which is an array.
const joinHeader = (value: string | string[]) =>
	typeof value === "string" ? value : value.join(", ");

class NodeHeaders {
	#values: IncomingHttpHeaders;

	constructor(values: IncomingHttpHeaders) {
		this.#values = values;
	}

	get(name: string): string | null {
		const key = name.toLowerCase();
		const value = Object.hasOwn(this.#values, key)
			? this.#values[key]
			: undefined;
		return value === undefined ? null : joinHeader(value);
	}

	has(name: string): boolean {
		return this.get(name) !== null;
	}

	*[Symbol.iterator](): IterableIterator<[string, string]> {
		for (const name in this.#values) {
			const value = this.#values[name];
			// A framework can remove a header by setting it to `undefined`.
			if (value !== undefined) yield [name, joinHeader(value)];
		}
	}
}

// Each part is read only when it's used.
class NodeHttpRequest implements HttpRequestHead {
	#request: IncomingMessage;

	constructor(request: IncomingMessage) {
		this.#request = request;
	}

	get method(): string {
		return this.#request.method ?? "GET";
	}

	get url(): string {
		const target = readTarget(this.#request);
		if (!target.startsWith("/")) return target;
		const { headers, socket } = this.#request;
		const protocol = (socket as TLSSocket).encrypted ? "https" : "http";
		return `${protocol}://${headers.host ?? "localhost"}${target}`;
	}

	get headers(): NodeHeaders {
		return new NodeHeaders(this.#request.headers);
	}
}

export const nodeReader: RequestReader<IncomingMessage> = {
	method: (request) => request.method ?? "GET",
	url: readTarget,
	contentType: (request) => request.headers["content-type"] ?? "",
	headers: (request) => {
		const headers: Record<string, string> = {};
		for (const name in request.headers) {
			const value = request.headers[name];
			if (value !== undefined) headers[name] = joinHeader(value);
		}
		return headers;
	},
	// A framework can set `body` without parsing one, so it's used only when
	// something read the request.
	parsedBody: (request: IncomingMessage & { body?: unknown }) =>
		wasRead(request) ? request.body : undefined,
	body: (request, contentType) => {
		if (wasRead(request)) throw bodyAlreadyRead();
		return new NodeBody(request, contentType);
	},
	bodyChunks: (request) => (hasBody(request) ? readChunks(request) : null),
	bodyUsed: wasRead,
	toHttpRequest: (request) => new NodeHttpRequest(request),
};
