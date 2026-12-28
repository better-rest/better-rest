import type { LowercaseHeadersOptionCheck } from "@better-rest/core/contract";
import type { Merge } from "@better-rest/core/utils";
import type { SseOptions } from "./sse.ts";

const respondBrand = Symbol("better-rest.respond");

/**
 * Options of a response returned with {@link respond}.
 *
 * @see {@link https://better-rest.dev/docs/route-builder#responses}
 */
export type RespondOptions = {
	/**
	 * From 200 to 599. Defaults to the only status the route defines, or `200`.
	 * The client types only `2xx` responses.
	 */
	status?: number;
	/** Response headers. A `content-type` header selects how the body is sent. */
	headers?: Record<string, unknown>;
	/** `Set-Cookie` header values, each sent as its own header. */
	cookies?: readonly string[];
	/** Overrides the app's `sse` options for this stream. */
	sse?: SseOptions;
};

/** A response returned with {@link respond}. */
export type ResponseEnvelope<TBody, TOptions extends object> = TOptions &
	ResponseEnvelopeBase<TBody>;

// Without these, TypeScript drops a response with `headers` or a `status` from
// a union with one that has the same body and neither.
type UnsetOptions<TOptions> = {
	[K in Exclude<"status" | "headers", keyof TOptions>]?: undefined;
};

/** The body of a {@link ResponseEnvelope}. */
export interface ResponseEnvelopeBase<TBody> {
	readonly body: TBody;
	readonly [respondBrand]: true;
}

export type ResponseEnvelopeFields<T> = Merge<
	Omit<T, typeof respondBrand | "status" | "body"> & {
		status: T extends { status: infer TStatus extends number } ? TStatus : 200;
	} & (T extends { body: infer TBody } ? { body: TBody } : unknown)
>;

// A `Response` is sent as it is, so options can't apply to it.
export type RespondBodyCheck<TBody> = [Extract<TBody, Response>] extends [never]
	? unknown
	: {
			"~error": "Return a Response directly. respond() options don't apply to it.";
		};

/**
 * Builds a response with a status, headers or cookies.
 *
 * @remarks An `undefined` body sends no body.
 *
 * @see {@link https://better-rest.dev/docs/route-builder#responses}
 */
export function respond<TBody, const TOptions extends RespondOptions = {}>(
	body: TBody & RespondBodyCheck<TBody>,
	options?: TOptions & LowercaseHeadersOptionCheck<TOptions>,
): ResponseEnvelope<TBody, NoInfer<TOptions & UnsetOptions<TOptions>>> {
	// `NoInfer` keeps the handler's expected return type from inferring options.
	return { ...options, body, [respondBrand]: true } as ResponseEnvelope<
		TBody,
		TOptions & UnsetOptions<TOptions>
	>;
}

export const isResponseEnvelope = (
	value: unknown,
): value is ResponseEnvelope<unknown, RespondOptions> =>
	typeof value === "object" &&
	value !== null &&
	(value as Record<symbol, unknown>)[respondBrand] === true;
