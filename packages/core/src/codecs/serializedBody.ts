import type { BodyValue, SerializedBody } from "./types.ts";

const serializedBodyBrand = Symbol("better-rest.serializedBody");

/**
 * Creates a body that is sent with its own headers. They replace headers of
 * the same name that a handler or a call sets. Without a `content-type`
 * header, the body is sent with the selected content type.
 *
 * @remarks A `FormData` body is always sent as `multipart/form-data`, with
 * the boundary the runtime generates, so its `content-type` header is
 * ignored.
 *
 * A `content-type` header replaces the selected one. The receiving side
 * decodes the body with the codec for the content type it receives. Route
 * types and OpenAPI documents still show the declared content type.
 *
 * @see {@link https://better-rest.vercel.app/docs/http-behavior/encoding#codec-headers}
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
