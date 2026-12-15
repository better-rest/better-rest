import type { SseEvent, SseFormat } from "@better-rest/core";

const sseBrand = Symbol("better-rest.sse");

/** An event created with {@link sseEvent}. */
export type SseServerEvent<T> = SseEvent<T> & {
	readonly [sseBrand]: true;
};

const serializeData = (data: unknown) => {
	let serialized: string | undefined;
	try {
		serialized = JSON.stringify(data);
	} catch (error) {
		throw new TypeError("SSE event data must be JSON serializable.", {
			cause: error,
		});
	}
	if (serialized === undefined) {
		throw new TypeError("SSE event data must have a JSON representation.");
	}
	return serialized;
};

export const isSseServerEvent = (
	value: unknown,
): value is SseServerEvent<unknown> =>
	typeof value === "object" &&
	value !== null &&
	(value as Record<symbol, unknown>)[sseBrand] === true;

export const toSseEvent = (value: unknown): SseEvent<unknown> => {
	if (!isSseServerEvent(value)) return { data: value };
	const { [sseBrand]: _brand, ...event } = value;
	return event;
};

/**
 * Options of Server-Sent Event responses.
 *
 * @see {@link https://better-rest.vercel.app/docs/server-sent-events#stream-options}
 */
export type SseOptions = {
	/** How event data is encoded, the same as the client's. JSON by default. */
	format?: SseFormat;
	/**
	 * Sends a comment after this many milliseconds without an event. Set it lower
	 * than your server's idle timeout. Off by default.
	 */
	keepAlive?: number;
	/** Sends a comment right after the headers. Off by default. */
	initialComment?: boolean;
};

const lineBreak = /\r\n|\r|\n/;

const formatSseEvent = (
	value: unknown,
	serialize: (data: unknown) => string,
) => {
	const event = toSseEvent(value);
	return [
		event.id === undefined ? undefined : `id: ${event.id}`,
		event.event === undefined ? undefined : `event: ${event.event}`,
		event.retry === undefined ? undefined : `retry: ${event.retry}`,
		// Data that spans lines is sent as one `data` field per line.
		...serialize(event.data)
			.split(lineBreak)
			.map((line) => `data: ${line}`),
		"",
		"",
	]
		.filter((line) => line !== undefined)
		.join("\n");
};

async function* withKeepAlive(
	events: AsyncIterable<string>,
	interval: number,
): AsyncIterable<string> {
	const iterator = events[Symbol.asyncIterator]();
	try {
		let next = iterator.next();
		// A disconnected client cancels the body, which ends this loop.
		while (true) {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const idle = new Promise<undefined>((resolve) => {
				timer = setTimeout(() => resolve(undefined), interval);
			});
			let result: IteratorResult<string> | undefined;
			try {
				result = await Promise.race([next, idle]);
			} finally {
				clearTimeout(timer);
			}
			if (!result) {
				yield ": keepalive\n\n";
				continue;
			}
			if (result.done) return;
			yield result.value;
			next = iterator.next();
		}
	} finally {
		await iterator.return?.();
	}
}

async function* frameEvents(
	body: AsyncIterable<unknown>,
	serialize: (data: unknown) => string,
	initialComment: boolean | undefined,
): AsyncIterable<string> {
	if (initialComment) yield ": ok\n\n";
	for await (const value of body) yield formatSseEvent(value, serialize);
}

export const frameSseStream = (
	body: AsyncIterable<unknown>,
	{ format, keepAlive, initialComment }: SseOptions = {},
): AsyncIterable<string> => {
	const events = frameEvents(
		body,
		format ? format.serialize : serializeData,
		initialComment,
	);
	return keepAlive === undefined ? events : withKeepAlive(events, keepAlive);
};

export const sseBody = (body: AsyncIterable<unknown>, options: SseOptions) => ({
	events: frameSseStream(body, options),
});

/**
 * Gives a yielded event an `id`, a name or a retry hint.
 *
 * @see {@link https://better-rest.vercel.app/docs/server-sent-events#event-ids-and-names}
 */
export function sseEvent<T>(
	data: T,
	options: Omit<SseEvent<T>, "data"> = {},
): SseServerEvent<T> {
	const event = { ...options, data };
	if (event.id !== undefined && /[\0\r\n]/u.test(event.id)) {
		throw new TypeError(
			"SSE event id must be a string without NUL, carriage return, or line feed.",
		);
	}
	if (event.event !== undefined && /[\r\n]/u.test(event.event)) {
		throw new TypeError(
			"SSE event name must be a string without carriage return or line feed.",
		);
	}
	if (
		event.retry !== undefined &&
		(!Number.isSafeInteger(event.retry) || event.retry < 0)
	) {
		throw new TypeError(
			"SSE retry must be a non-negative safe integer in milliseconds.",
		);
	}
	return { ...event, [sseBrand]: true };
}
