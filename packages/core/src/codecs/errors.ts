import { normalizeMediaType } from "./operations.ts";

// Names a value by its kind, never its content, so the error can be logged.
const describeValue = (value: unknown): string => {
	if (value === null) return "null";
	if (typeof value !== "object" && typeof value !== "function") {
		return typeof value;
	}
	if (Array.isArray(value)) return "Array";
	const name = (value as { constructor?: { name?: unknown } }).constructor
		?.name;
	return typeof name === "string" && name ? name : "Object";
};

/**
 * Thrown by a built-in codec for a value it can't encode, such as an object
 * sent as `image/png`.
 *
 * @remarks The JSON codec throws the errors of `JSON.stringify` instead.
 *
 * @see {@link http-behavior/encoding#built-in-codecs}
 */
export class BodySerializationError extends TypeError {
	/** The media type the value was serialized for, if the codec received one. */
	readonly mediaType: string | undefined;
	/** The kinds of values the codec encodes, such as `["FormData"]`. */
	readonly expected: readonly string[];
	/** The kind of value received, such as `"Object"`. */
	readonly received: string;

	constructor(options: {
		value: unknown;
		expected: readonly string[];
		headers?: Readonly<Record<string, string>>;
	}) {
		const mediaType =
			normalizeMediaType(options.headers?.["content-type"]) || undefined;
		const received = describeValue(options.value);
		super(
			`Cannot serialize ${received}${mediaType ? ` as ${mediaType}` : ""}: expected ${options.expected.join(", ")}.`,
		);
		this.name = "BodySerializationError";
		this.mediaType = mediaType;
		this.expected = options.expected;
		this.received = received;
	}
}
