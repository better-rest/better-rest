import type { BodyValue, DecodedBody } from "../body.ts";
import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import type { RouteDefinition } from "./routeDefinition.ts";
import type { InferSchema, SchemaValue } from "./request.ts";
import type { SseEvent } from "./sse.ts";
import type { Json } from "./json.ts";
import type { RouteError } from "./routeErrorClass.ts";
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

// A handler can return a stream or another body, so an inferred response can have
// both schemas.
type MissingBody<TResponse> = TResponse extends { sse: StandardSchemaV1 }
	? never
	: undefined;

// `sse` schemas describe stream items. Handlers produce schema inputs, and
// clients receive schema outputs wrapped in SSE events.
export type ServerResponseBody<TResponse> =
	| (TResponse extends { sse: infer TSchema extends StandardSchemaV1 }
			? AsyncIterable<InferSchema<TSchema, "input">>
			: never)
	| SchemaValue<TResponse, "body", "input", MissingBody<TResponse>>;

export type ServerResponseHeaders<TResponse> = TResponse extends {
	headers: infer TSchema extends StandardSchemaV1;
}
	? { headers: InferSchema<TSchema, "input"> }
	: unknown;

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

type ReceivedHeaderValues<
	T,
	TSide extends ReceivingSide,
> = TSide extends "client"
	? unknown extends T
		? T
		: { [TKey in keyof T]: HeaderValue<T[TKey]> }
	: T;

// Clients receive every header; defined ones narrow their keys.
type ReceivedHeaders<
	TDefinition,
	TSide extends ReceivingSide,
> = TDefinition extends { headers: infer TSchema extends StandardSchemaV1 }
	? Record<string, string> &
			ReceivedHeaderValues<InferSchema<TSchema, "output">, TSide>
	: Record<string, string>;

// Only a literal `content-type` tells how the client reads the body.
type DeclaredContentType<TResponse> =
	SchemaValue<TResponse, "headers", "output", unknown> extends {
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
	| (TResponse extends { sse: infer TSchema extends StandardSchemaV1 }
			? AsyncIterable<SseEvent<Received<InferSchema<TSchema, "output">, TSide>>>
			: never)
	| (TResponse extends { body: infer TSchema extends StandardSchemaV1 }
			? ReceivedBody<InferSchema<TSchema, "output">, TResponse, TSide>
			: MissingBody<TResponse>);

// The conditional always matches. It keeps editors from displaying this alias
// instead of the resolved object.
type ClientResponseEntry<
	TStatus extends number,
	TResponse,
	TSide extends ReceivingSide,
> = [TResponse] extends [unknown]
	? {
			status: TStatus;
			body: ClientBody<TResponse, TSide>;
			headers: ReceivedHeaders<TResponse, TSide>;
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

// A call only resolves with a successful response, so others aren't typed. The
// conditional on `E` always matches. It keeps editors and declaration emit from
// referring to this alias instead of the resolved union.
type SuccessfulResponse<
	E extends RouteDefinition,
	TSide extends ReceivingSide,
> = E extends { responses: infer TResponses }
	? {
			[TKeys in keyof TResponses]: TKeys extends ResponseKey
				? true extends IsStatusOutside<ResponseStatus<TKeys>, 2>
					? never
					: ClientResponseEntry<ResponseStatus<TKeys>, TResponses[TKeys], TSide>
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
	? SuccessfulResponse<E, TSide>
	: ClientResponseEntry<number, RawResponses[number], TSide>;

export type DefinedClientResponse<E extends RouteDefinition> = ReceivedResponse<
	E,
	"client"
>;

export type LocalResponse<E extends RouteDefinition> = ReceivedResponse<
	E,
	"local"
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
							SchemaValue<TErrors[TCode], "data", "output", undefined>,
							TSide
						>,
						TStatus,
						ReceivedHeaders<TErrors[TCode], TSide>
					>
				: never;
		}[Extract<keyof TErrors, string>]
	: never;
