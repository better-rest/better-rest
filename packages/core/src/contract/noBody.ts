const noBodyBrand = Symbol("better-rest.no-body");

/** A response without a body, declared with {@link noBody}. */
export type NoBodyResponse = { readonly [noBodyBrand]: true };

/**
 * Defines a response without a body. The status defaults to 204.
 *
 * @remarks Pass it to `.response()` in place of a body schema.
 *
 * @see {@link https://better-rest.dev/docs/route-builder#no-content-responses}
 */
export function noBody(): NoBodyResponse {
	return { [noBodyBrand]: true };
}

// Fetch refuses to create a response with a body for these.
export const hasNoBody = (status: number) =>
	status === 204 || status === 205 || status === 304;

export const isNoBodyResponse = (value: object): value is NoBodyResponse =>
	noBodyBrand in value;
