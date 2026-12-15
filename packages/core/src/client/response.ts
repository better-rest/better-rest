import {
	createBodyCodecRegistry,
	normalizeMediaType,
	type BodyCodecRegistry,
} from "../codecs/index.ts";
import type { Contract } from "../contract/contract.ts";
import type { RouteDefinition } from "../contract/routeDefinition.ts";
import type { SseEvent, SseFormat } from "../contract/sse.ts";
import type {
	ClientRouteError,
	ResponseDefinition,
	DefinedClientResponse,
} from "../contract/response.ts";
import {
	markDefined,
	RouteError,
	type RouteErrorDefinition,
} from "../contract/routeError.ts";
import {
	validateStandardSchema,
	type StandardSchemaV1,
} from "../standard-schema/index.ts";
import { parseSseStream } from "./stream.ts";
import {
	contractError,
	contractMismatch,
	validateResponseValue,
} from "./validateResponse.ts";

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

// Drops the plain `Error` a call also rejects with. `RouteError` extends
// `Error`, so `Exclude<TError, Error>` would drop the defined errors too.
type DefinedErrorsOf<TError> = TError extends unknown
	? Error extends TError
		? never
		: TError
	: never;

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
 * The route's defined errors, which its client call rejects with.
 *
 * @remarks Calls can also reject with other errors. Accepts a client route, a
 * route, or a whole tree, which returns a tree of types.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/fetch-client#type-helpers}
 * @see {@link https://better-rest.vercel.app/docs/errors#what-a-call-rejects-with}
 */
export type InferClientError<T extends ClientTypeSource> =
	T extends ClientRouteFunction
		? ReturnType<T> extends { readonly "~error"?: infer TError }
			? DefinedErrorsOf<Exclude<TError, undefined>>
			: never
		: T extends { readonly "~betterrest": infer TRoute extends RouteDefinition }
			? ClientRouteError<TRoute>
			: {
					[K in keyof T]: T[K] extends ClientTypeSource
						? InferClientError<T[K]>
						: never;
				};

export type DefinedErrorIn<T extends ClientTypeSource> = T extends
	| ClientRouteFunction
	| { readonly "~betterrest": RouteDefinition }
	? InferClientError<T>
	: {
			[K in keyof T]: T[K] extends ClientTypeSource
				? DefinedErrorIn<T[K]>
				: never;
		}[keyof T];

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

type StreamDataOf<TResponse> = TResponse extends {
	body: AsyncIterable<SseEvent<infer TData>>;
}
	? TData
	: never;

const STREAM_CONTENT_TYPE = "text/event-stream";

// Joined `Set-Cookie` values cannot be split again, so they are read as
// `cookies` instead of a header.
const readHeaderRecord = (rawResponse: Response) =>
	Object.fromEntries(
		[...rawResponse.headers].filter(([name]) => name !== "set-cookie"),
	);

const readHeaders = async (
	schema: ResponseDefinition | RouteErrorDefinition | undefined,
	rawResponse: Response,
	validate: boolean,
) => {
	const headers = readHeaderRecord(rawResponse);
	const cookies = rawResponse.headers.getSetCookie();
	if (!schema?.headers || !validate) return { headers, cookies };

	const result = await validateStandardSchema(schema.headers, headers);
	if (result.issues) {
		throw contractError(contractMismatch, result.issues);
	}
	// Keep headers the schema does not define.
	return { headers: { ...headers, ...result.value }, cookies };
};

const readBody = async (
	rawResponse: Response,
	mediaType: string,
	codecs: BodyCodecRegistry,
) => {
	if (!mediaType || rawResponse.body === null) return undefined;
	try {
		return await codecs.deserialize(
			rawResponse,
			mediaType,
			codecs.hasCustomDeserializers ? readHeaderRecord(rawResponse) : undefined,
		);
	} catch (cause) {
		throw contractError("Response body could not be decoded.", cause);
	}
};

const readValidated = async (
	schema: StandardSchemaV1 | undefined,
	value: unknown,
	validate: boolean,
) => {
	const result = await validateResponseValue(schema, value, validate);
	if (result.issues) {
		throw contractError(contractMismatch, result.issues);
	}
	return result.value;
};

const readCode = (body: unknown) =>
	typeof body === "object" &&
	body !== null &&
	"code" in body &&
	typeof body.code === "string"
		? body.code
		: undefined;

// Errors are always JSON, so custom codecs never read them.
const defaultCodecs = createBodyCodecRegistry([]);

const readErrorResponse = async (
	rawResponse: Response,
	mediaType: string,
	route: RouteDefinition,
	validate: boolean,
): Promise<Error> => {
	const { status } = rawResponse;
	const body = await readBody(rawResponse, mediaType, defaultCodecs);
	const code = readCode(body);
	if (code === undefined) {
		// The cause mirrors the envelope of a successful response.
		return new Error(`Request failed with status ${status}.`, {
			cause: {
				status,
				...(await readHeaders(undefined, rawResponse, false)),
				body,
			},
		});
	}

	const { message, data } = body as { message?: unknown; data?: unknown };
	const options = {
		status,
		message: typeof message === "string" ? message : code,
	};
	const definition =
		route.errors && Object.hasOwn(route.errors, code)
			? route.errors[code]
			: undefined;
	if (!definition) {
		return new RouteError(code, {
			...options,
			...(await readHeaders(undefined, rawResponse, false)),
			data,
		});
	}
	if (definition.status !== status) return contractError(contractMismatch);

	const [validatedData, received] = await Promise.all([
		readValidated(definition.data, data, validate),
		readHeaders(definition, rawResponse, validate),
	]);
	return markDefined(
		new RouteError(code, { ...options, ...received, data: validatedData }),
	);
};

export const readResponse = async <E extends RouteDefinition>(
	rawResponse: Response,
	route: E,
	validateResponse: boolean,
	codecs: BodyCodecRegistry,
	sseFormat?: SseFormat,
) => {
	const { status } = rawResponse;
	const mediaType = normalizeMediaType(rawResponse.headers.get("content-type"));

	if (!rawResponse.ok) {
		throw await readErrorResponse(
			rawResponse,
			mediaType,
			route,
			validateResponse,
		);
	}

	// An `sse` response must be a stream, and other responses must not be. A
	// declared `content-type` is checked with the other headers.
	const schema: ResponseDefinition | undefined = route.responses[status];
	const isStream = mediaType === STREAM_CONTENT_TYPE;
	const breaksContract = schema
		? isStream
			? "body" in schema && !("sse" in schema)
			: "sse" in schema && !("body" in schema)
		: Object.keys(route.responses).length > 0;
	if (isStream) {
		// A stream may never end, so it is cancelled instead of read.
		if (breaksContract) {
			rawResponse.body?.cancel().catch(() => {});
			throw contractError(contractMismatch);
		}
		if (rawResponse.body === null) {
			throw contractError("Server returned no stream body.");
		}
		const body = parseSseStream(
			schema?.sse,
			rawResponse as Response & {
				body: ReadableStream<Uint8Array<ArrayBuffer>>;
			},
			validateResponse,
			sseFormat,
		);
		return {
			status,
			...(await readHeaders(schema, rawResponse, validateResponse)),
			body,
		};
	}

	const value = await readBody(rawResponse, mediaType, codecs);
	if (breaksContract) {
		throw contractError(contractMismatch);
	}
	return {
		status,
		...(await readHeaders(schema, rawResponse, validateResponse)),
		body: await readValidated(schema?.body, value, validateResponse),
	};
};
