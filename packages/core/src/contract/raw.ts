import type { StandardSchemaV1 } from "../standard-schema/index.ts";

const rawBrand = Symbol("better-rest.raw");

/** A response declared with {@link raw}. */
export type RawResponse = {
	// Nested under the brand, so a raw response shares no key with response options.
	readonly [rawBrand]: { readonly description?: string };
};

export type RawResponses = {
	[status: number]: { body: StandardSchemaV1<unknown> };
};

/**
 * Declares that the route's handler returns a Fetch `Response`, which is sent
 * as it is.
 *
 * @remarks It must be the route's only response. The client types the route's
 * response as `status: number` and `body: unknown`.
 *
 * @see {@link https://better-rest.vercel.app/docs/route-builder#raw-responses}
 */
export function raw(
	options: {
		/** Describes the response in OpenAPI. */
		description?: string;
	} = {},
): RawResponse {
	return { [rawBrand]: options };
}

export const isRawResponse = (value: unknown): value is RawResponse =>
	typeof value === "object" && value !== null && rawBrand in value;

export const rawDescription = (value: RawResponse): string | undefined =>
	value[rawBrand].description;
