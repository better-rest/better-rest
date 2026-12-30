// Values Fetch sends as they are. Only servers send async iterables.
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

type Trim<T extends string> = T extends ` ${infer TRest}`
	? Trim<TRest>
	: T extends `${infer TRest} `
		? Trim<TRest>
		: T;

// The type of what `normalizeMediaType()` returns.
export type NormalizedMediaType<T extends string> = Lowercase<
	Trim<T extends `${infer TBase};${string}` ? TBase : T>
>;

// The type of what `decodeBody()` returns for a sent `T`, so change both together.
// `FormData` is multipart whatever the headers say.
type DecodedAs<T, TMediaType extends string> = T extends FormData
	? T
	: TMediaType extends "text/event-stream"
		? T
		: TMediaType extends `text/${string}`
			? T extends string
				? T
				: string
			: TMediaType extends "application/json" | `${string}+json`
				? T extends string
					? T
					: unknown
				: TMediaType extends "application/x-www-form-urlencoded"
					? URLSearchParams
					: TMediaType extends "multipart/form-data"
						? FormData
						: Blob;

// A `Blob` may have a type of its own, which only its value tells.
type DecodedByDefault<T> = T extends
	| ArrayBuffer
	| ArrayBufferView
	| Blob
	| ReadableStream<unknown>
	? Blob
	: T;

export type DecodedBody<
	T extends BodyValue,
	TContentType,
> = TContentType extends string
	? string extends TContentType
		? DecodedByDefault<T>
		: DecodedAs<T, NormalizedMediaType<TContentType>>
	: DecodedByDefault<T>;

const JSON_TYPE = "application/json";
// What Bun's `Response.json()` sets.
const BUN_JSON_TYPE = "application/json;charset=utf-8";
const BINARY_TYPE = "application/octet-stream";

export const formTypes: readonly string[] = [
	"multipart/form-data",
	"application/x-www-form-urlencoded",
];

export function normalizeMediaType(
	contentType: string | undefined | null,
): string {
	if (!contentType) return "";
	// Most bodies are JSON, and comparing is faster than parsing.
	if (contentType === JSON_TYPE || contentType === BUN_JSON_TYPE) {
		return JSON_TYPE;
	}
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

export const isJsonType = (mediaType: string) =>
	mediaType === JSON_TYPE || mediaType.endsWith("+json");

const isBinary = (value: unknown) =>
	value instanceof ArrayBuffer ||
	ArrayBuffer.isView(value) ||
	value instanceof ReadableStream;

// Follows `new Response()`, except that strings are data, so they are JSON.
// Binary types are stated, since runtimes disagree on them.
export const contentTypeFor = (
	value: unknown,
	declared: string | undefined,
): string => {
	// Multipart whatever the headers say.
	if (value instanceof FormData) return "multipart/form-data";
	if (declared !== undefined) return declared;
	if (value instanceof Blob) return value.type || BINARY_TYPE;
	if (value instanceof URLSearchParams)
		return "application/x-www-form-urlencoded";
	return isBinary(value) ? BINARY_TYPE : JSON_TYPE;
};

const isSentAsIs = (value: unknown) =>
	value instanceof FormData ||
	value instanceof Blob ||
	value instanceof URLSearchParams ||
	isBinary(value) ||
	isAsyncIterable(value);

export const isJsonBody = (value: unknown, contentType: string): boolean =>
	isJsonType(normalizeMediaType(contentType)) && !isSentAsIs(value);

export const encodeJson = (value: unknown): string => {
	const json = JSON.stringify(value);
	// `JSON.stringify()` throws for other values it can't encode, such as a bigint.
	if (json === undefined) throw new TypeError("Expected a JSON value");
	return json;
};

// Takes the content type from `contentTypeFor()`. Senders leave out the header
// of `FormData`, since the runtime sets one with the boundary it generates.
export const encodeBody = (value: unknown, contentType: string): BodyValue => {
	// Plain text is common, and comparing is faster than parsing.
	if (typeof value === "string" && contentType === "text/plain") return value;
	if (isSentAsIs(value)) return value as BodyValue;
	if (isJsonType(normalizeMediaType(contentType))) return encodeJson(value);
	if (typeof value === "string") return value;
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
