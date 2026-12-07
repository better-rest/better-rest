import type { BodyCodec, BodyCodecOperations } from "./types.ts";

/**
 * Creates a body codec for one media type, a pattern, or a list of both.
 *
 * @example
 * ```ts
 * const msgpack = bodyCodec("application/msgpack", {
 * 	serialize: (value) => encode(value),
 * 	deserialize: async (body) =>
 * 		decode(new Uint8Array(await body.arrayBuffer())),
 * });
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/http-behavior/encoding#custom-codecs}
 */
export function bodyCodec(
	mediaTypes: string | RegExp | readonly (string | RegExp)[],
	operations: BodyCodecOperations,
): BodyCodec {
	return {
		mediaTypes:
			typeof mediaTypes === "string" || mediaTypes instanceof RegExp
				? [mediaTypes]
				: mediaTypes,
		...operations,
	};
}
