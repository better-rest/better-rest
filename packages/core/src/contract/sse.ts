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
