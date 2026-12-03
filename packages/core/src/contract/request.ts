import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import type {
	RouteDefinition,
	RouteRequestDefinition,
} from "./routeDefinition.ts";
import type { EmptyObject, Merge } from "../utils/typeUtils.ts";
import type { PathParamNames } from "./path.ts";

/**
 * A params, query or headers schema. Each is an object of named values, which
 * the client sends as strings.
 */
export type RecordSchema = StandardSchemaV1<Record<string, unknown>, unknown>;

type RightMerge<TLeft, TRight> = Merge<Omit<TLeft, keyof TRight> & TRight>;

export type InferSchema<
	TSchema extends StandardSchemaV1,
	TIO extends "input" | "output",
> = NonNullable<TSchema["~standard"]["types"]>[TIO];

// Inputs must satisfy every schema, while outputs are shallow-merged in order.
type CombineSchemas<
	TLeft,
	TRight,
	TIO extends "input" | "output",
> = TIO extends "input" ? TLeft & TRight : RightMerge<TLeft, TRight>;

type InferSchemas<
	TSchemas extends readonly StandardSchemaV1[],
	TIO extends "input" | "output",
> = TSchemas extends readonly [infer TOnly extends StandardSchemaV1]
	? InferSchema<TOnly, TIO>
	: TSchemas extends readonly [
				infer TFirst extends StandardSchemaV1,
				...infer TRest extends readonly StandardSchemaV1[],
		  ]
		? CombineSchemas<InferSchema<TFirst, TIO>, InferSchemas<TRest, TIO>, TIO>
		: TSchemas extends readonly (infer TSchema extends StandardSchemaV1)[]
			? InferSchema<TSchema, TIO>
			: never;

type RequestSegment = "query" | "params" | "headers";

type InferRequestSegments<TRequest, TIO extends "input" | "output"> = {
	[
		TKey in Extract<keyof TRequest, RequestSegment>
	]: TRequest[TKey] extends readonly StandardSchemaV1[]
		? InferSchemas<TRequest[TKey], TIO>
		: never;
};

// Clients may omit a body whose schema accepts `undefined`. Its content type is
// a `content-type` header, so it is part of the headers.
type InferRequestBody<
	TBody,
	TIO extends "input" | "output",
> = TBody extends readonly StandardSchemaV1[]
	? InferSchemas<TBody, TIO> extends infer TValue
		? TIO extends "input"
			? undefined extends TValue
				? { body?: TValue }
				: { body: TValue }
			: { body: TValue }
		: never
	: never;

type DefinedRequest<E> = E extends { request: infer TRequest }
	? TRequest
	: EmptyObject;

// A defined path includes the prefix; a path derived from tree keys adds only
// static segments to it.
type ParamsPath<E> = E extends { path: infer TPath extends string }
	? TPath
	: E extends { prefix: infer TPrefix }
		? TPrefix
		: undefined;

// Dynamic path segments without a params schema are received as strings.
type ImplicitParamNames<E, TRequest> = TRequest extends { params: unknown }
	? never
	: PathParamNames<ParamsPath<E>>;

type InferRequestWith<
	TRequest,
	TParamNames,
	TIO extends "input" | "output",
	TEmpty,
> = [keyof TRequest | TParamNames] extends [never]
	? TEmpty
	: Merge<
			InferRequestSegments<TRequest, TIO> &
				([TParamNames] extends [never]
					? unknown
					: { params: { [TName in TParamNames & string]: string } }) &
				(TRequest extends { body: infer TBody }
					? InferRequestBody<TBody, TIO>
					: unknown)
		>;

/** Infers each defined request segment, or `TEmpty` when none is defined. */
type InferRequestFor<
	E extends { request?: RouteRequestDefinition },
	TIO extends "input" | "output",
	TEmpty,
> = InferRequestWith<
	DefinedRequest<E>,
	ImplicitParamNames<E, DefinedRequest<E>>,
	TIO,
	TEmpty
>;

type PartialKeys<T, TKey extends keyof T> = Merge<
	Omit<T, TKey> & Partial<Pick<T, TKey>>
>;

/** Headers a call sends that its route doesn't define, with lowercase names. */
export type ExtraHeaders = { [name: Lowercase<string>]: unknown };

// A call may send headers its route doesn't define, and defined headers that
// the client's `headers` always provide are optional. The extra headers are
// added after `PartialKeys`, whose `Omit` would drop the defined names into
// the index signature.
type CallHeaders<THeaders, TOptionalKeys extends PropertyKey> = [
	Extract<keyof THeaders, TOptionalKeys>,
] extends [never]
	? THeaders & ExtraHeaders
	: PartialKeys<THeaders, Extract<keyof THeaders, TOptionalKeys>> &
			ExtraHeaders;

type CallSegment<
	TRequest,
	TKey extends keyof TRequest,
	TOptionalKeys extends PropertyKey,
> = TKey extends "headers"
	? CallHeaders<TRequest[TKey], TOptionalKeys>
	: TRequest[TKey];

// A query or headers segment without required fields may be omitted, since
// the server always receives at least `{}`.
type IsOmittable<
	TRequest,
	TKey extends keyof TRequest,
	TOptionalKeys extends PropertyKey,
> = TKey extends "query" | "headers"
	? {} extends CallSegment<TRequest, TKey, TOptionalKeys>
		? true
		: false
	: false;

/**
 * The request a client sends, with `TFields` added. Routes without request
 * input take only headers.
 */
export type ClientRequestForDefinition<
	E extends RouteDefinition,
	TOptionalKeys extends PropertyKey = never,
	TFields = unknown,
> = CallRequest<InferRequestFor<E, "input", {}>, TOptionalKeys, TFields>;

type OmittableKeys<TRequest, TOptionalKeys extends PropertyKey> = {
	[TKey in keyof TRequest]: IsOmittable<
		TRequest,
		TKey,
		TOptionalKeys
	> extends true
		? TKey
		: never;
}[keyof TRequest];

type CallRequest<
	TRequest,
	TOptionalKeys extends PropertyKey,
	TFields,
> = CallRequestWith<
	TRequest,
	TOptionalKeys,
	TFields,
	OmittableKeys<TRequest, TOptionalKeys>
>;

// The remapped keys keep the modifiers of the request's own fields, such as an
// optional body.
type CallRequestWith<
	TRequest,
	TOptionalKeys extends PropertyKey,
	TFields,
	TOmittable,
> = Merge<
	{
		[
			TKey in keyof TRequest as TKey extends TOmittable ? never : TKey
		]: CallSegment<TRequest, TKey, TOptionalKeys>;
	} & {
		[
			TKey in keyof TRequest as TKey extends TOmittable ? TKey : never
		]?: CallSegment<TRequest, TKey, TOptionalKeys>;
	} & ("headers" extends keyof TRequest
			? unknown
			: { headers?: ExtraHeaders }) &
		TFields
>;

export type ServerRequest<E extends { request?: RouteRequestDefinition }> =
	InferRequestFor<E, "output", EmptyObject>;
