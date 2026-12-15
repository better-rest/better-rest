import type { StandardSchemaV1 } from "../standard-schema/index.ts";

/**
 * An event received from a stream.
 *
 * @see {@link https://better-rest.vercel.app/docs/server-sent-events#read-events}
 */
export type SseEvent<T> = {
	/** The yielded value. */
	data: T;
	/** The last event ID: this event's `id`, or the previous one's. */
	id?: string;
	/** The event name. */
	event?: string;
	/** The reconnection time the server suggests, in milliseconds. */
	retry?: number;
};

const sseResponseBrand = Symbol("better-rest.sse-response");

/** A stream response declared with {@link sse}. */
export type SseResponse<TSchema extends StandardSchemaV1 = StandardSchemaV1> = {
	readonly [sseResponseBrand]: TSchema;
};

/**
 * Defines a `text/event-stream` response whose schema validates the data of
 * each event.
 *
 * @remarks Pass it to `.response()` in place of a body schema.
 *
 * @see {@link https://better-rest.vercel.app/docs/server-sent-events}
 */
export function sse<const TSchema extends StandardSchemaV1>(
	schema: TSchema,
): SseResponse<TSchema> {
	return { [sseResponseBrand]: schema };
}

export const isSseResponse = (value: unknown): value is SseResponse =>
	typeof value === "object" && value !== null && sseResponseBrand in value;

export const sseSchema = (value: SseResponse): StandardSchemaV1 =>
	value[sseResponseBrand];

/**
 * Serializes the data of each Server-Sent Event, and deserializes it on the
 * client.
 *
 * @see {@link https://better-rest.vercel.app/docs/server-sent-events#data-format}
 */
export type SseFormat = {
	/** Returns the event data to send. It may span several lines. */
	serialize: (data: unknown) => string;
	/** Reads the data of a received event, with its lines joined by `\n`. */
	deserialize: (data: string) => unknown;
};

/**
 * Defines how event data is encoded, to send values JSON can't.
 *
 * @remarks Pass the same format to the server and the client in their `sse`
 * option.
 *
 * @see {@link https://better-rest.vercel.app/docs/server-sent-events#data-format}
 */
export function sseFormat<T>(format: {
	serialize: (data: T) => string;
	deserialize: (data: string) => T;
}): SseFormat {
	return format as SseFormat;
}
