/**
 * A body a codec can send: a string, bytes, `Blob`, `FormData`,
 * `URLSearchParams` or a stream. Only servers can send async iterables.
 *
 * @see {@link http-behavior/encoding#custom-codecs}
 */
export type BodyValue =
	| string
	| ArrayBuffer
	| ArrayBufferView
	| Blob
	| FormData
	| URLSearchParams
	| ReadableStream<Uint8Array>
	| AsyncIterable<string | Uint8Array>;

/** A body sent with its own headers, created with `serializedBody()`. */
export type SerializedBody = {
	readonly body: BodyValue;
	/** Headers with lowercase names. */
	readonly headers: Readonly<Record<string, string>>;
};

/** Encodes a value. Receives the headers sent with the body. */
export type BodySerializer = (
	value: unknown,
	headers: Readonly<Record<string, string>> & {
		readonly "content-type": string;
	},
) => BodyValue | SerializedBody | Promise<BodyValue | SerializedBody>;

/**
 * The body of an incoming request or response, read once with one of its
 * methods.
 *
 * @remarks On Node it isn't a Fetch `Request`, so use only these members.
 *
 * @see {@link http-behavior/encoding#custom-codecs}
 */
export type IncomingBody = {
	/** Reads the body as UTF-8 text. */
	text(): Promise<string>;
	/** Reads the body as UTF-8 text and parses it as JSON. */
	json(): Promise<unknown>;
	/** Reads the body as bytes. */
	arrayBuffer(): Promise<ArrayBuffer>;
	/** Reads the body as a `Blob` typed with the content type. */
	blob(): Promise<Blob>;
	/** Parses a `multipart/form-data` or `application/x-www-form-urlencoded` body. */
	formData(): Promise<FormData>;
	/** The body as a stream, or `null` when the request has no body. */
	readonly body: ReadableStream<Uint8Array> | null;
};

/**
 * Reads a body and returns the value the schema validates. Receives the headers
 * as received.
 */
export type BodyDeserializer = (
	body: IncomingBody,
	headers: Readonly<Record<string, string>>,
) => unknown | Promise<unknown>;

/** The operations of a body codec. At least one is required. */
export type BodyCodecOperations =
	| { serialize: BodySerializer; deserialize?: BodyDeserializer }
	| { serialize?: BodySerializer; deserialize: BodyDeserializer };

/**
 * Encodes and decodes bodies of a content type, created with `bodyCodec()`.
 *
 * @remarks A custom codec is chosen before the built-in ones, and an exact
 * string match wins over a pattern. `serialize` and `deserialize` are chosen
 * separately.
 *
 * @see {@link http-behavior/encoding#custom-codecs}
 */
export type BodyCodec = {
	mediaTypes: readonly (string | RegExp)[];
} & BodyCodecOperations;

/** A built-in codec, such as `formDataCodec`, which has both operations. */
export type BuiltInBodyCodec<TSerialized extends BodyValue, TDecoded> = {
	readonly mediaTypes: readonly (string | RegExp)[];
	/** Throws for a value the codec can't encode. */
	serialize: (
		value: unknown,
		headers?: Readonly<Record<string, string>>,
	) => TSerialized;
	deserialize: (
		body: IncomingBody,
		headers?: Readonly<Record<string, string>>,
	) => Promise<TDecoded>;
};
