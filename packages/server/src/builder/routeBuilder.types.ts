import type {
	DefaultMeta,
	IsNonSuccessStatus,
	LowercaseHeadersOptionCheck,
	PathParamNames,
	RawResponses,
	RouteDefinition,
	ServerRequest,
	ServerResponseBody,
	ServerResponseHeaders,
} from "@better-rest/core/contract";
import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";
import type {
	RespondBodyCheck,
	RespondOptions,
	ResponseEnvelope,
	ResponseEnvelopeBase,
	ResponseEnvelopeFields,
} from "../pipeline/respond.ts";
import type { SseServerEvent } from "../pipeline/sse.ts";
import type {
	DefaultContext,
	ExtendContext,
	InjectContext,
} from "./context.ts";
import type {
	EmptyObject,
	IsUnion,
	MaybePromise,
	Merge,
} from "@better-rest/core/utils";

type InferredSchema<TInput, TOutput = TInput> = StandardSchemaV1<
	TInput,
	TOutput
>;

type SseData<T> = T extends SseServerEvent<infer TData> ? TData : T;

type Trim<T extends string> = T extends ` ${infer TRest}`
	? Trim<TRest>
	: T extends `${infer TRest} `
		? Trim<TRest>
		: T;

// The lowercase base media type, without parameters, used to detect SSE envelopes.
type BaseMediaType<T extends string> = Lowercase<
	Trim<T extends `${infer TBase};${string}` ? TBase : T>
>;

// The base media type of an envelope's `content-type` header, if it has one.
type ImplicitContentType<TResponse> = TResponse extends {
	headers: { "content-type": infer TContentType extends string };
}
	? BaseMediaType<TContentType>
	: undefined;

// Async iterables are SSE streams unless a `content-type` header sends them
// through the body codecs; other bodies are JSON without one.
type IsSseEnvelope<TResponse> = TResponse extends {
	body: AsyncIterable<unknown>;
}
	? ImplicitContentType<TResponse> extends undefined | "text/event-stream"
		? true
		: false
	: false;

type SseBodies<TResponse> = TResponse extends { body: infer TBody }
	? IsSseEnvelope<TResponse> extends true
		? TBody
		: never
	: never;

type PlainBodies<TResponse> = TResponse extends { body: infer TBody }
	? IsSseEnvelope<TResponse> extends true
		? never
		: TBody
	: never;

type ImplicitStreamSchema<TBody> =
	TBody extends AsyncIterable<infer TItem>
		? InferredSchema<TItem, SseData<TItem>>
		: never;

// The envelopes of one status share one body schema, with SSE streams apart.
type ImplicitResponseContent<TResponse> = ([PlainBodies<TResponse>] extends [
	never,
]
	? unknown
	: { body: InferredSchema<PlainBodies<TResponse>> }) &
	([SseBodies<TResponse>] extends [never]
		? unknown
		: { sse: ImplicitStreamSchema<SseBodies<TResponse>> });

type ImplicitResponseHeaders<TResponse> = TResponse extends {
	headers: infer THeaders;
}
	? THeaders
	: never;

// Groups every envelope returned with one status into one definition.
type ImplicitResponseDefinition<TResponse> =
	ImplicitResponseContent<TResponse> &
		([ImplicitResponseHeaders<TResponse>] extends [never]
			? unknown
			: { headers: InferredSchema<ImplicitResponseHeaders<TResponse>> });

type ResponseStatuses<TResponse> = TResponse extends {
	status: infer TStatus extends number;
}
	? TStatus
	: never;

type InferredResponses<TResponse> = {
	[TStatus in ResponseStatuses<TResponse>]: Merge<
		ImplicitResponseDefinition<Extract<TResponse, { status: TStatus }>>
	>;
};

// `respond()` results carry their own envelope fields, `undefined` is a
// bodyless 200, and any other value is the 200 body.
type EnvelopeOf<TResult> =
	TResult extends ResponseEnvelope<unknown, object>
		? ResponseEnvelopeFields<TResult>
		: TResult extends undefined | void
			? { status: 200 }
			: { status: 200; body: TResult };

// better-rest frames SSE itself, so `text/event-stream` bodies must be streams.
type InvalidStreamEnvelope<TEnvelope> = TEnvelope extends unknown
	? ImplicitContentType<TEnvelope> extends "text/event-stream"
		? TEnvelope extends { body: AsyncIterable<unknown> }
			? never
			: TEnvelope
		: never
	: never;

type NonSuccessStatus<TEnvelope> = TEnvelope extends {
	status: infer TStatus extends number;
}
	? true extends IsNonSuccessStatus<TStatus>
		? TStatus
		: never
	: never;

// A handler that only throws returns `never`: a route without a successful
// response.
export type ValidImplicitResult<TResult> =
	Awaited<TResult> extends infer TAwaited
		? [TAwaited] extends [never]
			? unknown
			: ValidEnvelopes<EnvelopeOf<TAwaited>>
		: never;

// Inferred responses cannot be streamed as `text/event-stream` without a
// stream body, and errors are thrown, so their statuses are successful.
type ValidEnvelopes<TEnvelope> = [
	InvalidStreamEnvelope<TEnvelope> | NonSuccessStatus<TEnvelope>,
] extends [never]
	? unknown
	: never;

// A returned `Response` is sent as is, so a route that may return one
// describes any response, like a route defined with `raw()`. The completed
// route flattens it.
export type InferredRoute<TRoute, TResult> = Omit<TRoute, "responses"> & {
	responses: [Extract<Awaited<TResult>, Response>] extends [never]
		? InferredResponses<EnvelopeOf<Awaited<TResult>>>
		: RawResponses;
};

export type RuntimeRouteHandler = (
	request: unknown,
) => unknown | Promise<unknown>;

export type ServerRouteBuilderState = Partial<RouteDefinition> & {
	readonly handler?: unknown;
	readonly middleware?: readonly RuntimeRouteHandler[];
	/** Set by `.static()`, whose handler returns the same response for every request. */
	readonly static?: true;
};

type WithSseItems<T> =
	T extends AsyncIterable<infer TItem>
		? AsyncIterable<TItem | SseServerEvent<TItem>>
		: T;

type DefinedStatus<TRoute extends RouteDefinition> = Extract<
	keyof TRoute["responses"],
	number
>;

// `respond()` may omit the route's only status, or 200 among several.
type DefaultStatus<TRoute extends RouteDefinition> =
	IsUnion<DefinedStatus<TRoute>> extends true
		? Extract<DefinedStatus<TRoute>, 200>
		: DefinedStatus<TRoute>;

// The `respond()` results a handler may return, one for each defined status.
type RespondResults<TRoute extends RouteDefinition> = {
	[TStatus in keyof TRoute["responses"]]: TStatus extends number
		? ResponseEnvelope<
				WithSseItems<ServerResponseBody<TRoute["responses"][TStatus]>>,
				ServerResponseHeaders<TRoute["responses"][TStatus]> &
					(TStatus extends DefaultStatus<TRoute>
						? { status?: TStatus }
						: { status: TStatus })
			>
		: never;
}[keyof TRoute["responses"]];

// Handlers may return the body of a route's only defined response directly.
type PlainResponseBody<TRoute extends RouteDefinition> =
	IsUnion<DefinedStatus<TRoute>> extends true
		? never
		: TRoute["responses"][DefinedStatus<TRoute>] extends infer TResponse
			? TResponse extends { body: unknown } | { sse: unknown }
				? WithSseItems<ServerResponseBody<TResponse>>
				: undefined | void
			: never;

// Routes defined with `raw()` describe every status, and return a `Response`.
type HandlerResult<TRoute extends RouteDefinition> = MaybePromise<
	number extends DefinedStatus<TRoute>
		? Response
		: RespondResults<TRoute> | PlainResponseBody<TRoute>
>;

/**
 * The `respond` handlers and middleware receive: `respond()`, with `status`
 * limited to `TStatus`.
 *
 * @see {@link https://better-rest.vercel.app/docs/route-builder#responses}
 */
export type RouteRespond<TStatus extends number = number> = <
	TBody,
	const TOptions extends Omit<RespondOptions, "status"> & {
		status?: TStatus;
	} = {},
>(
	body: TBody & RespondBodyCheck<TBody>,
	options?: TOptions & LowercaseHeadersOptionCheck<TOptions>,
) => ResponseEnvelope<TBody, NoInfer<TOptions>>;

// Routes with defined responses respond with one of their statuses.
type RespondStatusFor<TRoute extends RouteDefinition> =
	HasDefinedResponses<TRoute> extends true ? DefinedStatus<TRoute> : number;

/** Request fields every handler and middleware receives besides the validated request. */
type HandlerFields = {
	/** Aborts when the client disconnects. */
	signal: AbortSignal;
};

// Handlers and middleware throw `errors.CODE(...)` without `new`.
type ErrorFactories<TErrors> = Merge<{
	[K in keyof TErrors]: TErrors[K] extends abstract new (
		...args: infer TArgs
	) => infer TError
		? (...args: TArgs) => TError
		: TErrors[K];
}>;

type ErrorsOf<TRoute extends RouteDefinition> = TRoute extends {
	errors: infer TErrors;
}
	? ErrorFactories<TErrors>
	: EmptyObject;

export type RouteRequest<
	TRoute extends RouteDefinition,
	TContext extends object = EmptyObject,
> = Merge<
	ServerRequest<TRoute> &
		HandlerFields & {
			route: TRoute;
			context: Merge<Readonly<TContext>>;
			errors: ErrorsOf<TRoute>;
			/** Returns a response with a status or headers the route defines. */
			respond: RouteRespond<RespondStatusFor<TRoute>>;
		}
>;

export type RouteHandler<
	TRoute extends RouteDefinition,
	TContext extends object = EmptyObject,
> = (
	...args: [request: RouteRequest<TRoute, TContext>]
) => HandlerResult<TRoute>;

/** A route, a route tree, or a contract implementer tree, whose `$context()` and `use()` are ignored. */
export type HandlerTree =
	| { readonly "~betterrest": RouteDefinition }
	| { readonly [key: string]: HandlerTree | ((...args: never) => unknown) };

// Server routes and implementer leaves carry their handler context and the
// initial context the host provides as type-only definition fields. Contract
// routes do not, because the context is selected when they are implemented.
export type ContextOf<TRoute> = TRoute extends {
	readonly context?: infer TContext extends object;
}
	? TContext
	: DefaultContext;

/** The initial context the host must provide for a route. */
export type InitialContextOf<TRoute> = TRoute extends {
	readonly initialContext?: (context: infer TContext extends object) => void;
}
	? TContext
	: DefaultContext;

/**
 * Type-only definition fields of a server route: the context its handler
 * receives, and the initial context the host provides. The initial context is
 * a parameter, so a route tree requires the intersection of its routes'.
 */
export type ContextFields<TInitial extends object, TContext extends object> = {
	readonly context?: TContext;
	readonly initialContext?: (context: TInitial) => void;
};

// The route as handlers receive it: the runtime strips the handler, and the
// context fields exist only in types.
type HandlerRouteOf<TRoute extends RouteDefinition> = Extract<
	Merge<Omit<TRoute, "handler" | "context" | "initialContext">>,
	RouteDefinition
>;

/**
 * Infers the handler signature for a route definition.
 *
 * @remarks Use a route defined without `.handler()` to write its handler
 * separately. Pass a route tree or a contract implementer to infer a matching
 * tree of handler types. The context is the one selected with `$context()`, or
 * `DefaultContext` for contract routes passed directly.
 *
 * @see {@link https://better-rest.vercel.app/docs/route-builder#type-helpers}
 */
export type InferServerHandler<T extends HandlerTree> = T extends {
	readonly "~betterrest": infer TRoute extends RouteDefinition;
}
	? RouteHandler<HandlerRouteOf<TRoute>, ContextOf<TRoute>>
	: {
			[
				K in keyof T as T[K] extends HandlerTree ? K : never
			]: InferServerHandler<Extract<T[K], HandlerTree>>;
		};

export type HasDefinedResponses<TRoute> = TRoute extends {
	responses: infer TResponses;
}
	? keyof TResponses extends never
		? false
		: true
	: false;

/** Routes with defined responses must return one of them; other routes may return any valid result. */
export type AllowedHandlerResult<TRoute extends RouteDefinition> =
	HasDefinedResponses<TRoute> extends true ? HandlerResult<TRoute> : unknown;

/** Rejects invalid implicit response envelopes. */
export type ValidHandlerResult<TRoute extends RouteDefinition, TResult> =
	HasDefinedResponses<TRoute> extends true
		? unknown
		: ValidImplicitResult<TResult>;

/** Whether a route reads no request input, so `.static()` can complete it. */
export type IsStaticRoute<TRoute> = keyof (TRoute extends {
	request: infer TRequest;
}
	? TRequest
	: EmptyObject) extends never
	? [
			| PathParamNames<TRoute extends { path: infer TPath } ? TPath : never>
			| PathParamNames<
					TRoute extends { prefix: infer TPrefix } ? TPrefix : never
			  >,
		] extends [never]
		? true
		: false
	: false;

type StaticBody<TResult> =
	TResult extends ResponseEnvelopeBase<infer TBody> ? TBody : TResult;

type Includes<T, TValue> = [Extract<T, TValue>] extends [never] ? false : true;

/** Rejects promises, function bodies, which are not called, and stream bodies, which can be sent only once. */
export type ValidStaticResult<TRoute extends RouteDefinition, TResult> =
	Includes<TResult | StaticBody<TResult>, PromiseLike<unknown>> extends true
		? {
				"~error": "Static values are not awaited. Use .handler() for async responses.";
			}
		: Includes<StaticBody<TResult>, (...args: never) => unknown> extends true
			? {
					"~error": "Static values are sent as is, not called. Use .handler() to compute a response.";
				}
			: Includes<
						StaticBody<TResult>,
						AsyncIterable<unknown> | ReadableStream
				  > extends true
				? {
						"~error": "Static bodies cannot be streams, which can be sent only once. Use .handler() for streams.";
					}
				: ValidHandlerResult<TRoute, TResult>;

type HandlerRequests<T> = T extends (...args: never) => unknown
	? Parameters<T>[0]
	: { [K in keyof T]: HandlerRequests<T[K]> };

type HandlerResponses<T> = T extends (...args: never) => unknown
	? Awaited<ReturnType<T>>
	: { [K in keyof T]: HandlerResponses<T[K]> };

/**
 * Infers the request a handler receives, including context and `signal`.
 *
 * @remarks The first parameter of {@link InferServerHandler}. Pass a route
 * tree to infer a matching tree of request types.
 *
 * @see {@link https://better-rest.vercel.app/docs/route-builder#type-helpers}
 */
export type InferServerRequest<TRoute extends HandlerTree> = HandlerRequests<
	InferServerHandler<TRoute>
>;

/**
 * Infers the result a handler may return.
 *
 * @remarks The awaited return type of {@link InferServerHandler}. Pass a route
 * tree to infer a matching tree of response types.
 *
 * @see {@link https://better-rest.vercel.app/docs/route-builder#type-helpers}
 */
export type InferServerResponse<TRoute extends HandlerTree> = HandlerResponses<
	InferServerHandler<TRoute>
>;

declare const injectedContext: unique symbol;

/**
 * A response middleware may return: the response `next()` resolves to, a
 * `respond()` result, or an object of the same shape, such as a response
 * restored from a cache.
 */
export type MiddlewareResponse = RespondOptions & { readonly body?: unknown };

/**
 * The response `next()` resolves to: the downstream result as a `respond()`
 * envelope with its status set. It carries the context injected with `next()`
 * as a type-only key, so returning it types the context of later middleware
 * and the handler.
 */
export type NextResponse<TInjected extends object> = ResponseEnvelope<
	unknown,
	Omit<RespondOptions, "status"> & { status: number }
> & { readonly [injectedContext]: TInjected };

/** The context a middleware returning `TResponse` injects. */
// The tuple collects the injected context of every member of a union of
// responses, so responses that inject nothing do not add `EmptyObject` to it.
export type InjectedOf<TResponse> = [
	TResponse extends { readonly [injectedContext]: infer TInjected }
		? TInjected
		: never,
] extends [infer TInjected extends object]
	? [TInjected] extends [never]
		? EmptyObject
		: TInjected
	: EmptyObject;

/** Options of `next()`. */
export type NextOptions<TInjected extends object> = {
	/** Values added to the context of later middleware and the handler. */
	context?: TInjected;
};

type Controls = {
	/** Runs later middleware and the handler, and resolves to their response. */
	next: <TInjected extends object = EmptyObject>(
		options?: NextOptions<TInjected>,
	) => Promise<NextResponse<TInjected>>;
};

type UnknownRequest = {
	params: unknown;
	headers: unknown;
	body: unknown;
	query: unknown;
	errors: Readonly<Record<string, unknown>>;
};

export type RequestFields = Partial<UnknownRequest>;

/** The metadata shape a route carries, or `DefaultMeta` for routes without one. */
export type MetaShapeOf<TRoute> = TRoute extends {
	readonly metaShape?: infer TShape;
}
	? Exclude<TShape, undefined>
	: DefaultMeta;

// Later `.meta()` calls may set metadata, so middleware added before any is
// set reads the declared shape.
type MiddlewareRoute<TRoute extends RouteDefinition> = TRoute extends {
	meta: object;
}
	? TRoute
	: TRoute & { readonly meta?: Partial<MetaShapeOf<TRoute>> };

/** The request inline middleware receives, typed by its route and context. */
export type MiddlewareRequest<
	TRoute extends RouteDefinition,
	TContext extends object,
> = RouteRequest<MiddlewareRoute<TRoute>, TContext> & UnknownRequest & Controls;

/** The request reusable middleware receives, with request segments typed as unknown and `route.meta` typed by the declared shape. */
export type ReusableMiddlewareRequest<
	TRequest extends RequestFields,
	TContext extends object,
	TMetaShape extends object = DefaultMeta,
> = HandlerFields &
	Omit<TRequest, "errors"> &
	(TRequest extends { errors: infer TErrors }
		? { errors: ErrorFactories<TErrors> }
		: EmptyObject) &
	UnknownRequest & {
		route: Omit<RouteDefinition, "meta"> & {
			readonly meta?: Partial<TMetaShape>;
		};
		context: Readonly<TContext>;
		/** Returns a response with a status, media type, or headers. */
		respond: RouteRespond;
	} & Controls;

/**
 * Middleware defined with `route.middleware()`. It carries the context it
 * reads as a type-only field. `.use()` adds the part of that context the route
 * doesn't have yet to the route's initial context.
 */
export type ReusableMiddleware<
	TRequest extends RequestFields,
	TContext extends object,
	TResult extends MaybePromise<MiddlewareResponse>,
	TMetaShape extends object = DefaultMeta,
> = ((
	request: ReusableMiddlewareRequest<TRequest, TContext, TMetaShape>,
) => TResult) & {
	readonly "~betterrest": { readonly context?: TContext };
};

/** Any middleware defined with `route.middleware()`. */
// oxlint-disable-next-line typescript/no-explicit-any
export type AnyReusableMiddleware = ReusableMiddleware<any, any, any, any>;

type MiddlewareContext<TMiddleware extends AnyReusableMiddleware> = NonNullable<
	TMiddleware["~betterrest"]["context"]
>;

// Context the middleware reads but the route does not have yet.
type MissingContext<
	TContext extends object,
	TMiddleware extends AnyReusableMiddleware,
> = Omit<MiddlewareContext<TMiddleware>, keyof TContext>;

/** The route's initial context after using reusable middleware: the context it reads and the route lacks is provided by the host. */
export type InitialAfterReusable<
	TInitial extends object,
	TContext extends object,
	TMiddleware extends AnyReusableMiddleware,
> = ExtendContext<TInitial, MissingContext<TContext, TMiddleware>>;

/** The context after using reusable middleware: missing context it reads is added, then the context it injects. */
export type ContextAfterReusable<
	TContext extends object,
	TMiddleware extends AnyReusableMiddleware,
> = ContextAfterInline<
	ExtendContext<TContext, MissingContext<TContext, TMiddleware>>,
	Awaited<ReturnType<TMiddleware>>
>;

/** The context after inline middleware that returns `TResponse`. */
export type ContextAfterInline<
	TContext extends object,
	TResponse,
> = InjectContext<TContext, InjectedOf<TResponse>>;
