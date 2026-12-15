import { bodyCodec } from "./bodyCodec.ts";
import { BodySerializationError } from "./errors.ts";
import { isAsyncIterable } from "./operations.ts";
import type {
	BodyCodec,
	BodyValue,
	BuiltInBodyCodec,
	IncomingBody,
} from "./types.ts";

// Fetch handlers detect it to send `Response.json` instead.
export const serializeJson = (value: unknown): string => {
	const body = JSON.stringify(value);
	if (body === undefined) throw new TypeError("Expected a JSON body");
	return body;
};

// Narrows `bodyCodec()`, which types its operations as any codec's, to the
// operations a built-in codec defines.
const builtIn = <TSerialized extends BodyValue, TDecoded>(
	mediaTypes: string | RegExp | readonly (string | RegExp)[],
	operations: {
		serialize: (
			value: unknown,
			headers?: Readonly<Record<string, string>>,
		) => TSerialized;
		deserialize: (body: IncomingBody) => Promise<TDecoded>;
	},
) =>
	bodyCodec(mediaTypes, operations) as BuiltInBodyCodec<TSerialized, TDecoded>;

/**
 * The built-in codec of `application/json` and `+json` media types.
 *
 * @remarks The client's types are the schema's output or the handler's return
 * type, but the value has been through JSON: a `Date` arrives as a string, and
 * a `Map` as `{}`. Use schemas whose output is what JSON sends, or a codec that
 * keeps the types.
 *
 * @see {@link http-behavior/encoding#built-in-codecs}
 * @see {@link http-behavior/encoding#what-the-client-receives}
 */
export const jsonCodec: BuiltInBodyCodec<string, unknown> = builtIn(
	["application/json", /\+json$/],
	{
		serialize: serializeJson,
		// Returned without an async wrapper, so Fetch's native parser adds no
		// promise per request.
		deserialize: (body) => body.json(),
	},
);

/**
 * The built-in codec of `application/x-www-form-urlencoded`, as
 * `URLSearchParams`.
 *
 * @see {@link http-behavior/encoding#built-in-codecs}
 */
export const urlEncodedCodec: BuiltInBodyCodec<
	URLSearchParams,
	URLSearchParams
> = builtIn("application/x-www-form-urlencoded", {
	serialize: (value, headers) => {
		if (!(value instanceof URLSearchParams)) {
			throw new BodySerializationError({
				value,
				expected: ["URLSearchParams"],
				headers,
			});
		}
		return value;
	},
	deserialize: async (body) => new URLSearchParams(await body.text()),
});

/**
 * The built-in codec of `multipart/form-data`, as `FormData`.
 *
 * @see {@link http-behavior/encoding#built-in-codecs}
 */
export const formDataCodec: BuiltInBodyCodec<FormData, FormData> = builtIn(
	"multipart/form-data",
	{
		serialize: (value, headers) => {
			if (!(value instanceof FormData)) {
				throw new BodySerializationError({
					value,
					expected: ["FormData"],
					headers,
				});
			}
			return value;
		},
		deserialize: (body) => body.formData(),
	},
);

// The items of an async iterable can only be checked as they are sent.
const serializeBodyValue = (
	value: unknown,
	headers?: Readonly<Record<string, string>>,
): BodyValue => {
	if (
		typeof value === "string" ||
		value instanceof ArrayBuffer ||
		ArrayBuffer.isView(value) ||
		value instanceof Blob ||
		value instanceof FormData ||
		value instanceof URLSearchParams ||
		value instanceof ReadableStream ||
		isAsyncIterable(value)
	)
		return value as BodyValue;
	throw new BodySerializationError({
		value,
		expected: [
			"string",
			"ArrayBuffer",
			"ArrayBufferView",
			"Blob",
			"FormData",
			"URLSearchParams",
			"ReadableStream",
			"AsyncIterable",
		],
		headers,
	});
};

/**
 * The built-in codec of `text/*` media types. Sends any body Fetch can send,
 * and receives a UTF-8 string.
 *
 * @remarks Type text bodies as `string`, which is what they arrive as, whatever
 * was sent.
 *
 * @see {@link http-behavior/encoding#built-in-codecs}
 */
export const textCodec: BuiltInBodyCodec<BodyValue, string> = builtIn(
	/^text\//,
	{
		serialize: serializeBodyValue,
		deserialize: (body) => body.text(),
	},
);

/**
 * The built-in codec of every other media type. Sends any body Fetch can send,
 * and receives a `Blob`.
 *
 * @remarks Type binary bodies as `Blob`, which is what they arrive as, whatever
 * was sent.
 *
 * @see {@link http-behavior/encoding#built-in-codecs}
 */
export const binaryCodec: BuiltInBodyCodec<BodyValue, Blob> = builtIn(/.*/, {
	serialize: serializeBodyValue,
	deserialize: (body) => body.blob(),
});

// Ordered from specific media types to the binary fallback.
export const defaultBodyCodecs: readonly BodyCodec[] = [
	jsonCodec,
	urlEncodedCodec,
	formDataCodec,
	textCodec,
	binaryCodec,
];
