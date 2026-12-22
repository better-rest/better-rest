import { decodeBody, normalizeMediaType } from "../body.ts";
import type { Contract } from "../contract/contract.ts";
import type { RouteDefinition } from "../contract/routeDefinition.ts";
import type { SseEvent } from "../contract/sse.ts";
import type {
	ClientRouteError,
	DefinedClientResponse,
} from "../contract/response.ts";
import { RouteError } from "../contract/routeError.ts";
import { parseSseStream } from "./stream.ts";

type ClientRouteFunction = (...args: never[]) => Promise<unknown>;

// Client calls resolve with a response, never a promise, so the response is
// read from the returned promise without `Awaited`.
type ResolvedResponse<T extends ClientRouteFunction> = T extends (
	...args: never
) => Promise<infer TResponse>
	? TResponse
	: never;

export type ClientTypeSource =
	| Contract
	| ClientRouteFunction
	| { readonly [key: string]: ClientTypeSource };

/**
 * Every response a call resolves with, as a union narrowed by `status`.
 *
 * @remarks Accepts a client route, a route, or a whole tree, which returns a
 * tree of types.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/fetch-client#type-helpers}
 */
export type InferClientResponse<T extends ClientTypeSource> =
	T extends ClientRouteFunction
		? ResolvedResponse<T>
		: T extends { readonly "~betterrest": infer TRoute extends RouteDefinition }
			? DefinedClientResponse<TRoute>
			: {
					[K in keyof T]: T[K] extends ClientTypeSource
						? InferClientResponse<T[K]>
						: never;
				};

/**
 * Every error a call rejects with: always `Error`, plus any errors the route
 * defines.
 *
 * @remarks Accepts a client route, a route, or a whole tree, which returns one
 * union of the errors of all its routes. It's the error type of `safe()` and
 * of TanStack Query.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/fetch-client#type-helpers}
 * @see {@link https://better-rest.vercel.app/docs/errors#what-a-call-rejects-with}
 */
export type InferClientError<T extends ClientTypeSource> = ErrorsOfTree<
	InferClientErrors<T>
>;

// Flattens the tree of types `InferClientErrors` returns into one union.
type ErrorsOfTree<T> = T extends Error
	? T
	: { [K in keyof T]: ErrorsOfTree<T[K]> }[keyof T];

/**
 * The errors of each route, as a tree of types: always `Error`, plus any
 * errors the route defines.
 *
 * @remarks Accepts a client route, a route, or a whole tree. For one union of
 * the errors of all its routes, use `InferClientError`.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/fetch-client#type-helpers}
 * @see {@link https://better-rest.vercel.app/docs/errors#what-a-call-rejects-with}
 */
export type InferClientErrors<T extends ClientTypeSource> =
	T extends ClientRouteFunction
		? ReturnType<T> extends { readonly "~error"?: infer TError }
			? Exclude<TError, undefined> | Error
			: Error
		: T extends { readonly "~betterrest": infer TRoute extends RouteDefinition }
			? ClientRouteError<TRoute> | Error
			: {
					[K in keyof T]: T[K] extends ClientTypeSource
						? InferClientErrors<T[K]>
						: never;
				};

/**
 * The `data` of each event of a stream, or `never` for other routes.
 *
 * @remarks Accepts a client route, a route, or a whole tree, which returns a
 * tree of types.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/fetch-client#type-helpers}
 */
export type InferClientStreamData<T extends ClientTypeSource> =
	T extends ClientRouteFunction
		? StreamDataOf<ResolvedResponse<T>>
		: T extends { readonly "~betterrest": infer TRoute extends RouteDefinition }
			? StreamDataOf<DefinedClientResponse<TRoute>>
			: {
					[K in keyof T]: T[K] extends ClientTypeSource
						? InferClientStreamData<T[K]>
						: never;
				};

type StreamDataOf<TResponse> = TResponse extends { body: infer TBody }
	? TBody extends AsyncIterable<SseEvent<infer TData>>
		? TData
		: never
	: never;

const STREAM_CONTENT_TYPE = "text/event-stream";

// Joined `Set-Cookie` values cannot be split again, so they are read as
// `cookies` instead of a header.
const readHeaders = (rawResponse: Response) => ({
	headers: Object.fromEntries(
		[...rawResponse.headers].filter(([name]) => name !== "set-cookie"),
	),
	cookies: rawResponse.headers.getSetCookie(),
});

const readBody = async (rawResponse: Response, mediaType: string) => {
	if (rawResponse.body === null) return undefined;
	try {
		// Bun leaves the content type out of a text response until it is sent. Over
		// HTTP, a response without a body has an empty one and no content type.
		if (!mediaType) return (await rawResponse.text()) || undefined;
		return await decodeBody(rawResponse, mediaType);
	} catch (cause) {
		throw new Error("Response body could not be decoded.", { cause });
	}
};

const readCode = (body: unknown) =>
	typeof body === "object" &&
	body !== null &&
	"code" in body &&
	typeof body.code === "string"
		? body.code
		: undefined;

const readErrorResponse = async (
	rawResponse: Response,
	mediaType: string,
): Promise<Error> => {
	const { status } = rawResponse;
	const body = await readBody(rawResponse, mediaType);
	const code = readCode(body);
	if (code === undefined) {
		// The cause mirrors the envelope of a successful response.
		return new Error(`Request failed with status ${status}.`, {
			cause: {
				status,
				...readHeaders(rawResponse),
				body,
			},
		});
	}

	const { message, data } = body as { message?: unknown; data?: unknown };
	return new RouteError(code, {
		status,
		message: typeof message === "string" ? message : code,
		...readHeaders(rawResponse),
		data,
	});
};

export const readResponse = async (rawResponse: Response) => {
	const { status } = rawResponse;
	const mediaType = normalizeMediaType(rawResponse.headers.get("content-type"));
	if (!rawResponse.ok) throw await readErrorResponse(rawResponse, mediaType);
	if (mediaType !== STREAM_CONTENT_TYPE) {
		const body = await readBody(rawResponse, mediaType);
		return { status, ...readHeaders(rawResponse), body };
	}
	if (rawResponse.body === null) {
		throw new Error("Server returned no stream body.");
	}
	const body = parseSseStream(
		rawResponse as Response & { body: ReadableStream<Uint8Array<ArrayBuffer>> },
	);
	return { status, ...readHeaders(rawResponse), body };
};
