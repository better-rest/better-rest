import type { HttpRequest, HttpRequestHead } from "../builder/httpRequest.ts";
import { bodyAlreadyRead, type RequestReader } from "./requestHandler.ts";

type BodyReader<TRequest> = Pick<
	RequestReader<TRequest>,
	"contentType" | "body" | "bodyChunks" | "bodyUsed"
>;

// The request that middleware, guards and handlers receive. It keeps the body
// they read, so the route can still read it.
export class ServedRequest<TRequest> implements HttpRequest {
	#request: TRequest;
	#reader: BodyReader<TRequest>;
	#head: HttpRequestHead;
	#kept: Promise<Blob> | undefined;
	// The handler reads last, so it can stream a body that doesn't fit in memory.
	keepsStream = true;

	constructor(
		request: TRequest,
		reader: BodyReader<TRequest>,
		head: HttpRequestHead,
	) {
		this.#request = request;
		this.#reader = reader;
		this.#head = head;
	}

	get method() {
		return this.#head.method;
	}

	get url() {
		return this.#head.url;
	}

	get headers() {
		return this.#head.headers;
	}

	get signal() {
		return this.#head.signal;
	}

	get isKept() {
		return this.#kept !== undefined;
	}

	get bodyUsed() {
		return !this.#kept && this.#reader.bodyUsed(this.#request);
	}

	get body() {
		if (!this.#reader.bodyChunks(this.#request)) return null;
		return ReadableStream.from(this.#readChunks()) as ReadableStream<
			Uint8Array<ArrayBuffer>
		>;
	}

	async text() {
		return (await this.#read()).text();
	}

	async json() {
		return (await this.#read()).json();
	}

	async arrayBuffer() {
		return (await this.#read()).arrayBuffer();
	}

	async blob() {
		return (await this.#read()).blob();
	}

	async formData(): Promise<FormData> {
		return (await this.#read()).formData();
	}

	async #read() {
		const contentType = this.#reader.contentType(this.#request);
		this.#kept ??= this.#reader.body(this.#request, contentType).blob();
		// A blob's own type is lowercase, which breaks a multipart boundary.
		return new Response(await this.#kept, {
			headers: { "content-type": contentType },
		});
	}

	async *#readChunks() {
		if (this.#kept) {
			yield* (await this.#kept).stream();
			return;
		}
		if (this.bodyUsed) throw bodyAlreadyRead();
		const chunks = this.#reader.bodyChunks(this.#request)!;
		if (!this.keepsStream) {
			yield* chunks;
			return;
		}
		// One growing buffer, since keeping each chunk of a body sent in tiny ones
		// takes many times its size.
		let size = 0;
		let buffer = new Uint8Array(0);
		for await (const chunk of chunks) {
			const start = size;
			size += chunk.byteLength;
			if (size > buffer.length) {
				const grown = new Uint8Array(Math.max(size, buffer.length * 2));
				grown.set(buffer.subarray(0, start));
				buffer = grown;
			}
			buffer.set(chunk, start);
			yield chunk;
		}
		this.#kept = Promise.resolve(new Blob([buffer.subarray(0, size)]));
	}
}
