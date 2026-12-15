// Values Fetch and Node send as they are. Only servers send async iterables.
export type BodyValue =
	| string
	| ArrayBuffer
	| ArrayBufferView
	| Blob
	| FormData
	| URLSearchParams
	| ReadableStream<Uint8Array>
	| AsyncIterable<string | Uint8Array>;

// The methods of a `Request` or `Response` that read a body. Node implements
// them without Fetch.
export type IncomingBody = {
	text(): Promise<string>;
	json(): Promise<unknown>;
	blob(): Promise<Blob>;
	formData(): Promise<FormData>;
};

const JSON_TYPE = "application/json";

export function normalizeMediaType(
	contentType: string | undefined | null,
): string {
	if (!contentType) return "";
	const parametersStart = contentType.indexOf(";");
	return (
		parametersStart === -1 ? contentType : contentType.slice(0, parametersStart)
	)
		.trim()
		.toLowerCase();
}

export const isAsyncIterable = (
	value: unknown,
): value is AsyncIterable<unknown> =>
	value !== null &&
	(typeof value === "object" || typeof value === "function") &&
	Symbol.asyncIterator in value;

const isJsonType = (mediaType: string) =>
	mediaType === JSON_TYPE || mediaType.endsWith("+json");

const isBodyValue = (value: unknown): value is BodyValue =>
	typeof value === "string" ||
	value instanceof ArrayBuffer ||
	ArrayBuffer.isView(value) ||
	value instanceof Blob ||
	value instanceof URLSearchParams ||
	value instanceof ReadableStream ||
	isAsyncIterable(value);

const toJson = (value: unknown): string => {
	const body = JSON.stringify(value);
	if (body === undefined) throw new TypeError("Expected a JSON body");
	return body;
};

// `FormData` is multipart, whatever the headers say.
export const contentTypeFor = (
	value: unknown,
	declared: string | undefined,
): string =>
	value instanceof FormData ? "multipart/form-data" : (declared ?? JSON_TYPE);

// Takes the content type from `contentTypeFor()`. Senders leave out the header
// of `FormData`, since the runtime sets one with the boundary it generates.
export const encodeBody = (value: unknown, contentType: string): BodyValue => {
	if (value instanceof FormData) return value;
	if (isJsonType(normalizeMediaType(contentType))) return toJson(value);
	if (isBodyValue(value)) return value;
	throw new TypeError(
		`Cannot send ${value === null ? "null" : typeof value} as ${contentType}.`,
	);
};

// Returns the body's own promise where it can, so a JSON request waits for one.
export const decodeBody = (
	body: IncomingBody,
	mediaType: string,
): Promise<unknown> => {
	if (isJsonType(mediaType)) return body.json();
	if (mediaType === "multipart/form-data") return body.formData();
	if (mediaType === "application/x-www-form-urlencoded")
		return body.text().then((text) => new URLSearchParams(text));
	return mediaType.startsWith("text/") ? body.text() : body.blob();
};
