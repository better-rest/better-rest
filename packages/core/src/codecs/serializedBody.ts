import type { BodyValue, SerializedBody } from "./types.ts";

const serializedBodyBrand = Symbol("better-rest.serializedBody");

/**
 * Creates a body that is sent with its own headers, which replace those of the
 * same name set by a handler or call.
 *
 * @remarks A `content-type` header changes what is sent, but not the content
 * type in the route's types and OpenAPI. `FormData` is always sent as
 * `multipart/form-data`.
 *
 * @see {@link http-behavior/encoding#codec-headers}
 */
export function serializedBody(
	body: BodyValue,
	options: { headers?: Record<string, string> } = {},
): SerializedBody {
	const headers: Record<string, string> = {};
	for (const name in options.headers) {
		headers[name.toLowerCase()] = options.headers[name]!;
	}
	return { body, headers, [serializedBodyBrand]: true } as SerializedBody;
}

export const isSerializedBody = (value: unknown): value is SerializedBody =>
	typeof value === "object" && value !== null && serializedBodyBrand in value;
