import type { StandardSchemaV1 } from "../standard-schema/index.ts";

const rawBrand = Symbol("better-rest.raw");

/** A response declared with {@link raw}. */
export type RawResponse = { readonly [rawBrand]: true };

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
export function raw(): RawResponse {
	return { [rawBrand]: true };
}

export const isRawResponse = (value: unknown): value is RawResponse =>
	typeof value === "object" && value !== null && rawBrand in value;
