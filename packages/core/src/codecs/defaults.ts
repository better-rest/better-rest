import { bodyCodec } from "./bodyCodec.ts";
import { BodySerializationError } from "./errors.ts";
import { isAsyncIterable } from "./operations.ts";
import type {
	BodyCodec,
	BodyValue,
	BuiltInBodyCodec,
	IncomingBody,
} from "./types.ts";

/** The built-in JSON serializer. Fetch handlers detect it to send `Response.json` instead. */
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
 * The built-in codec of `application/json` and `+json` media types. It
 * serializes any value `JSON.stringify` encodes, and throws for others, such
 * as `undefined`.
 *
 * @remarks Types don't change with what JSON can represent. The receiving
 * side's type is the schema's output, or the handler's return type without a
 * schema, but it receives what `JSON.stringify` made of the value: a `Date` is
 * typed as a `Date` and arrives as a string, a `Map` or `Set` as `{}`, and an
 * `undefined` property is left out. A `bigint` throws, which fails the
 * request. Use schemas whose output JSON can represent, or a codec for a
 * format that can.
 *
 * @see {@link https://rest-rpc.vercel.app/docs/http-behavior/encoding#built-in-codecs}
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
 * The built-in codec of `application/x-www-form-urlencoded`. It serializes
 * `URLSearchParams` and throws a `BodySerializationError` for other values.
 *
 * @see {@link https://rest-rpc.vercel.app/docs/http-behavior/encoding#built-in-codecs}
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
 * The built-in codec of `multipart/form-data`. It serializes `FormData` and
 * throws a `BodySerializationError` for other values.
 *
 * @remarks Wrap it in a custom codec to send other values as multipart, such
 * as objects with `File` fields.
 *
 * @see {@link https://rest-rpc.vercel.app/docs/http-behavior/encoding#built-in-codecs}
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

// The text and binary formats have no structure of their own, so their codecs
// send any body the runtime can send. The items of an async iterable are only
// checked as they are sent.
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
 * The built-in codec of `text/*` media types. It serializes any `BodyValue`
 * as is, such as a string, a `Blob` or a stream, and throws a
 * `BodySerializationError` for other values. It decodes a body whole into a
 * string, as UTF-8.
 *
 * @remarks The receiving side always gets a string, whatever was sent, but its
 * type is the schema's output, or the handler's return type without a schema.
 * A `Blob` a handler returns as `text/csv` is typed as a `Blob` on the client
 * and arrives as a string. Strings are sent as UTF-8, while bytes, a `Blob` or
 * a stream are sent as they are, so text in another encoding arrives garbled.
 *
 * @see {@link https://rest-rpc.vercel.app/docs/http-behavior/encoding#built-in-codecs}
 */
export const textCodec: BuiltInBodyCodec<BodyValue, string> = builtIn(
	/^text\//,
	{
		serialize: serializeBodyValue,
		deserialize: (body) => body.text(),
	},
);

/**
 * The built-in codec of every media type no other codec lists. It serializes
 * any `BodyValue` as is, such as a string, bytes, a `Blob` or a stream,
 * streams as their chunks arrive, and throws a `BodySerializationError` for
 * other values. It decodes a body whole into a `Blob`.
 *
 * @remarks The receiving side always gets a `Blob`, whatever was sent, but its
 * type is the schema's output, or the handler's return type without a schema.
 * A `Uint8Array` a handler returns is typed as a `Uint8Array` on the client
 * and arrives as a `Blob`, and a request body schema that expects a
 * `Uint8Array` rejects every request. Type received binary
 * bodies as `Blob`, or decode them with a custom codec.
 *
 * @see {@link https://rest-rpc.vercel.app/docs/http-behavior/encoding#built-in-codecs}
 */
export const binaryCodec: BuiltInBodyCodec<BodyValue, Blob> = builtIn(/.*/, {
	serialize: serializeBodyValue,
	deserialize: (body) => body.blob(),
});

// The codecs every client and server uses after those in `bodyCodecs`,
// ordered from specific media types to the binary fallback.
export const defaultBodyCodecs: readonly BodyCodec[] = [
	jsonCodec,
	urlEncodedCodec,
	formDataCodec,
	textCodec,
	binaryCodec,
];
