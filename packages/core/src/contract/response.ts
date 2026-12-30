import type { BodyValue, DecodedBody } from "../body.ts";
import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import type { RouteDefinition } from "./routeDefinition.ts";
import type { InferSchema } from "./request.ts";
import type { SseEvent } from "./sse.ts";
import type { Json } from "./json.ts";
import type { ErrorSchemaValue } from "./routeError.ts";
import type { RouteError } from "./routeErrorClass.ts";
import type { Merge } from "../utils/typeUtils.ts";
import type { RawResponses } from "./raw.ts";
import type { IsStatusOutside } from "./routeBuilder.types.ts";

export type ResponseHeadersSchema = StandardSchemaV1<
	unknown,
	Record<string, unknown>
>;

// The headers schema's `content-type` declares the content type.
export type ResponseDefinition = {
	body?: StandardSchemaV1;
	sse?: StandardSchemaV1;
	headers?: ResponseHeadersSchema;
	description?: string;
};

/**
 * Options of a defined response.
 *
 * @see {@link https://better-rest.dev/docs/route-builder#defined-responses}
 */
export type ResponseOptions = {
	/** From 200 to 599. Defaults to `200`. The client types only `2xx` responses. */
	status?: number;
	headers?: ResponseHeadersSchema;
	/** Describes the response in OpenAPI. */
	description?: string;
};

export type RouteResponses = Record<number, ResponseDefinition>;

type BodySchema<TResponse> = TResponse extends {
	body: infer TSchema extends StandardSchemaV1;
}
	? TSchema
	: never;

type SseSchema<TResponse> = TResponse extends {
	sse: infer TSchema extends StandardSchemaV1;
}
	? TSchema
	: never;

// `keyof never` is every key, so bodyless responses are checked first.
type HasBody<TResponse> = [
	BodySchema<TResponse> | SseSchema<TResponse>,
] extends [never]
	? false
	: true;

type ResponseHeadersFor<TResponse> = TResponse extends {
	headers: infer THeaders extends ResponseHeadersSchema;
}
	? THeaders
	: never;

type ResponseHeadersMetadata<TResponse, TIO extends "input" | "output"> = [
	ResponseHeadersFor<TResponse>,
] extends [never]
	? unknown
	: {
			headers: InferSchema<ResponseHeadersFor<TResponse>, TIO>;
		};

type InferOptional<TSchema, TIO extends "input" | "output"> = [
	TSchema,
] extends [never]
	? never
	: TSchema extends StandardSchemaV1
		? InferSchema<TSchema, TIO>
		: never;

// `sse` schemas describe stream items. Handlers produce schema inputs, and
// clients receive schema outputs wrapped in SSE events.
type ServerBody<TResponse> =
	| InferOptional<BodySchema<TResponse>, "input">
	| ([SseSchema<TResponse>] extends [never]
			? never
			: AsyncIterable<InferOptional<SseSchema<TResponse>, "input">>);

export type ServerResponseBody<TResponse> =
	HasBody<TResponse> extends false ? undefined : ServerBody<TResponse>;

export type ServerResponseHeaders<TResponse> = ResponseHeadersMetadata<
	TResponse,
	"input"
>;

type ReceivingSide = "client" | "local";

// A client reads values from JSON. `call()` receives them as they are.
type Received<T, TSide extends ReceivingSide> = TSide extends "client"
	? T extends Exclude<BodyValue, string>
		? T
		: Json<T>
	: T;

// Headers are sent as strings, and `undefined` ones are left out. Types such as
// `"a" | "b"` stay as they are.
type HeaderValue<T> = T extends string | undefined ? T : string;

type ReceivedHeaders<T, TSide extends ReceivingSide> = TSide extends "client"
	? unknown extends T
		? T
		: { [TKey in keyof T]: HeaderValue<T[TKey]> }
	: T;

// Only a literal `content-type` tells how the client reads the body.
type DeclaredContentType<TResponse> =
	InferOptional<ResponseHeadersFor<TResponse>, "output"> extends {
		"content-type"?: infer TContentType;
	}
		? TContentType
		: undefined;

type ReceivedBody<
	T,
	TResponse,
	TSide extends ReceivingSide,
> = TSide extends "client"
	? T extends BodyValue
		? DecodedBody<T, DeclaredContentType<TResponse>>
		: Json<T>
	: T;

type ClientBody<TResponse, TSide extends ReceivingSide> =
	| ReceivedBody<
			InferOptional<BodySchema<TResponse>, "output">,
			TResponse,
			TSide
	  >
	| ([SseSchema<TResponse>] extends [never]
			? never
			: AsyncIterable<
					SseEvent<
						Received<InferOptional<SseSchema<TResponse>, "output">, TSide>
					>
				>);

type ServerResponseEntry<TStatus extends number, TResponse> =
	HasBody<TResponse> extends false
		? Merge<{ status: TStatus } & ResponseHeadersMetadata<TResponse, "input">>
		: Merge<
				{
					status: TStatus;
					body: ServerBody<TResponse>;
				} & ResponseHeadersMetadata<TResponse, "input">
			>;

// Clients receive every response header; defined headers narrow their keys.
type ClientResponseHeaders<TResponse, TSide extends ReceivingSide> = [
	ResponseHeadersFor<TResponse>,
] extends [never]
	? Record<string, string>
	: Record<string, string> &
			ReceivedHeaders<
				InferSchema<ResponseHeadersFor<TResponse>, "output">,
				TSide
			>;

// The conditional always matches. It keeps editors from displaying this alias
// instead of the resolved object.
type ClientResponseEntry<
	TStatus extends number,
	TResponse,
	TSide extends ReceivingSide,
> = [TResponse] extends [unknown]
	? {
			status: TStatus;
			body: HasBody<TResponse> extends false
				? undefined
				: ClientBody<TResponse, TSide>;
			headers: ClientResponseHeaders<TResponse, TSide>;
			/** `Set-Cookie` values. Always empty in browsers. */
			cookies: readonly string[];
		}
	: never;

type ResponseKey = number | `${number}`;

type ResponseStatus<TStatus> = TStatus extends number
	? TStatus
	: TStatus extends `${infer TNumber extends number}`
		? TNumber
		: never;

// A call only resolves with a successful response, so others aren't typed.
type ResponseEntryFor<
	TSide extends ReceivingSide | "server",
	TStatus extends number,
	TResponse,
> = TSide extends ReceivingSide
	? true extends IsStatusOutside<TStatus, 2>
		? never
		: ClientResponseEntry<TStatus, TResponse, TSide>
	: ServerResponseEntry<TStatus, TResponse>;

// The conditional always matches. It keeps editors and declaration emit from
// referring to this alias instead of the resolved union.
type ResponseUnion<
	E extends RouteDefinition,
	TSide extends ReceivingSide | "server",
> = E extends { responses: infer TResponses }
	? {
			[TKeys in keyof TResponses]: TKeys extends ResponseKey
				? ResponseEntryFor<TSide, ResponseStatus<TKeys>, TResponses[TKeys]>
				: never;
		}[keyof TResponses]
	: never;

type RedirectStatus = 301 | 302 | 303 | 307 | 308;

// `fetch` follows a redirect to a response of another URL, so a route that may
// redirect can resolve with any response, like one defined with `raw()`.
type ReceivedResponse<
	E extends RouteDefinition,
	TSide extends ReceivingSide,
> = [Extract<keyof E["responses"], RedirectStatus>] extends [never]
	? ResponseUnion<E, TSide>
	: ClientResponseEntry<number, RawResponses[number], TSide>;

export type DefinedClientResponse<E extends RouteDefinition> = ReceivedResponse<
	E,
	"client"
>;

export type LocalResponse<E extends RouteDefinition> = ReceivedResponse<
	E,
	"local"
>;

export type ServerResponse<E extends RouteDefinition> = ResponseUnion<
	E,
	"server"
>;

// The top-level conditional keeps editors from displaying this alias instead of the resolved union.
export type ClientRouteError<
	E extends RouteDefinition,
	TSide extends ReceivingSide = "client",
> = E extends {
	errors: infer TErrors;
}
	? {
			[TCode in Extract<keyof TErrors, string>]: TErrors[TCode] extends {
				status: infer TStatus extends number;
			}
				? RouteError<
						TCode,
						Received<
							ErrorSchemaValue<TErrors[TCode], "data", "output", undefined>,
							TSide
						>,
						TStatus,
						Record<string, string> &
							ReceivedHeaders<
								ErrorSchemaValue<TErrors[TCode], "headers", "output", unknown>,
								TSide
							>
					>
				: never;
		}[Extract<keyof TErrors, string>]
	: never;
