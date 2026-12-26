import type { HttpRequest } from "./httpRequest.ts";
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

type BaseMediaType<T extends string> = Lowercase<
	Trim<T extends `${infer TBase};${string}` ? TBase : T>
>;

type ImplicitContentType<TResponse> = TResponse extends {
	headers: { "content-type": infer TContentType extends string };
}
	? BaseMediaType<TContentType>
	: undefined;

// Async iterables are SSE streams unless a `content-type` header sends them
// as plain chunks. A `ReadableStream` is sent as it is.
type IsSseEnvelope<TResponse> = TResponse extends {
	body: ReadableStream<unknown>;
}
	? false
	: TResponse extends { body: AsyncIterable<unknown> }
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

type ImplicitResponseContent<TResponse> = ([PlainBodies<TResponse>] extends [
	never,
]
	? unknown
	: { body: InferredSchema<PlainBodies<TResponse>> }) &
	([SseBodies<TResponse>] extends [never]
		? unknown
		: { sse: ImplicitStreamSchema<SseBodies<TResponse>> });

type ImplicitHeaderNames<TResponse> = TResponse extends {
	headers: infer THeaders;
}
	? keyof THeaders
	: never;

// A header that only some of a status's responses have may be `undefined`.
type ImplicitHeaderValue<TResponse, TName> = TResponse extends {
	headers: infer THeaders;
}
	? TName extends keyof THeaders
		? THeaders[TName]
		: undefined
	: undefined;

type ImplicitResponseHeaders<TResponse> = {
	[TName in ImplicitHeaderNames<TResponse>]: ImplicitHeaderValue<
		TResponse,
		TName
	>;
};

type ImplicitResponseDefinition<TResponse> =
	ImplicitResponseContent<TResponse> &
		([ImplicitHeaderNames<TResponse>] extends [never]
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
			? { status: 200; body: undefined }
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

type NoContentWithBody<TEnvelope> = TEnvelope extends {
	status: 204 | 205;
	body: infer TBody;
}
	? [TBody] extends [undefined]
		? never
		: TEnvelope
	: never;

// A handler that only throws returns `never`: a route without a successful
// response.
type ValidImplicitResult<TResult> =
	Awaited<TResult> extends infer TAwaited
		? [TAwaited] extends [never]
			? unknown
			: ValidEnvelopes<EnvelopeOf<TAwaited>>
		: never;

// Errors are thrown, so returned statuses are successful.
type ValidEnvelopes<TEnvelope> = [
	| InvalidStreamEnvelope<TEnvelope>
	| NonSuccessStatus<TEnvelope>
	| NoContentWithBody<TEnvelope>,
] extends [never]
	? unknown
	: never;

// A returned `Response` is sent as is, so a route that may return one describes
// any response, like a route defined with `raw()`.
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
	readonly beforeValidation?: readonly RuntimeRouteHandler[];
	readonly middleware?: readonly RuntimeRouteHandler[];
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

type PlainResponseBody<TRoute extends RouteDefinition> = [
	DefaultStatus<TRoute>,
] extends [never]
	? never
	: TRoute["responses"][DefaultStatus<TRoute>] extends infer TResponse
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
 * The `respond()` that handlers and middleware receive, limited to the route's
 * statuses.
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

type RespondStatusFor<TRoute extends RouteDefinition> =
	HasDefinedResponses<TRoute> extends true ? DefinedStatus<TRoute> : number;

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
	ServerRequest<TRoute> & {
		route: TRoute;
		context: Merge<Readonly<TContext>>;
		errors: ErrorsOf<TRoute>;
		/** The request as it was sent. `headers` are the validated ones. */
		request: HttpRequest;
		/** Builds a response with a status, headers or cookies. */
		respond: RouteRespond<RespondStatusFor<TRoute>>;
	}
>;

export type RouteHandler<
	TRoute extends RouteDefinition,
	TContext extends object = EmptyObject,
> = (
	...args: [request: RouteRequest<TRoute, TContext>]
) => HandlerResult<TRoute>;

type HandlerTree =
	| { readonly "~betterrest": RouteDefinition }
	| { readonly [key: string]: HandlerTree | ((...args: never) => unknown) };

// Contract routes carry no context, because it is selected when they are
// implemented.
type ContextOf<TRoute> = TRoute extends {
	readonly context?: infer TContext extends object;
}
	? TContext
	: DefaultContext;

export type InitialContextOf<TRoute> = TRoute extends {
	readonly initialContext?: (context: infer TContext extends object) => void;
}
	? TContext
	: DefaultContext;

/**
 * Type-only fields that carry a route's context. The initial context is a
 * parameter, so a route tree requires the intersection of its routes'.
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
 * The full handler signature of a route.
 *
 * @remarks Infer it from a route before `.handler()` to write the handler
 * separately. Also takes a route tree or contract implementer, and returns a
 * tree of types.
 *
 * @see {@link https://better-rest.dev/docs/route-builder#type-helpers}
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

export type AllowedHandlerResult<TRoute extends RouteDefinition> =
	HasDefinedResponses<TRoute> extends true ? HandlerResult<TRoute> : unknown;

export type ValidHandlerResult<TRoute extends RouteDefinition, TResult> =
	HasDefinedResponses<TRoute> extends true
		? unknown
		: ValidImplicitResult<TResult>;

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

// Functions are not called, and streams can be sent only once.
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
 * The object a handler receives, with every handler argument.
 *
 * @remarks Also takes a route tree, and returns a tree of types.
 *
 * @see {@link https://better-rest.dev/docs/route-builder#type-helpers}
 */
export type InferServerRequest<TRoute extends HandlerTree> = HandlerRequests<
	InferServerHandler<TRoute>
>;

/**
 * What a handler can return for the route's responses.
 *
 * @remarks Also takes a route tree, and returns a tree of types.
 *
 * @see {@link https://better-rest.dev/docs/route-builder#type-helpers}
 */
export type InferServerResponse<TRoute extends HandlerTree> = HandlerResponses<
	InferServerHandler<TRoute>
>;

declare const injectedContext: unique symbol;

/**
 * A response middleware may return: the one from `next()` or a `respond()`
 * result.
 */
export type MiddlewareResponse = RespondOptions & { readonly body?: unknown };

/** The response `next()` resolves to, typed with the context it injects. */
export type NextResponse<TInjected extends object> = ResponseEnvelope<
	unknown,
	Omit<RespondOptions, "status"> & { status: number }
> & { readonly [injectedContext]: TInjected };

// The tuple collects the injected context of every member of a union of
// responses, so responses that inject nothing do not add `EmptyObject` to it.
type InjectedOf<TResponse> = [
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
	/**
	 * Runs later middleware and the handler, and returns their response. It's a
	 * promise when any of them is asynchronous.
	 */
	next: <TInjected extends object = EmptyObject>(
		options?: NextOptions<TInjected>,
	) => MaybePromise<NextResponse<TInjected>>;
};

type UnknownInput = {
	params: unknown;
	headers: unknown;
	body: unknown;
	query: unknown;
};

type UnknownRequest = UnknownInput & {
	errors: Readonly<Record<string, unknown>>;
};

export type RequestFields = Partial<UnknownRequest>;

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

export type WithoutInput<TRequest> = Omit<TRequest, keyof UnknownInput>;

// Reusable middleware may also be added after validation, so its type has the
// input, which it can't rely on here.
export type WithUnknownInput<TRequest> = WithoutInput<TRequest> & UnknownInput;

/** The request reusable middleware receives. */
export type ReusableMiddlewareRequest<
	TRequest extends RequestFields,
	TContext extends object,
	TMetaShape extends object = DefaultMeta,
> = Omit<TRequest, "errors"> &
	(TRequest extends { errors: infer TErrors }
		? { errors: ErrorFactories<TErrors> }
		: EmptyObject) &
	UnknownRequest & {
		route: Omit<RouteDefinition, "meta"> & {
			readonly meta?: Partial<TMetaShape>;
		};
		context: Readonly<TContext>;
		/** The request as it was sent. */
		request: HttpRequest;
		/** Builds a response with a status, headers or cookies. */
		respond: RouteRespond;
	} & Controls;

/** Middleware defined with `route.middleware()`. */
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

type MissingContext<
	TContext extends object,
	TMiddleware extends AnyReusableMiddleware,
> = Omit<MiddlewareContext<TMiddleware>, keyof TContext>;

/**
 * The initial context after reusable middleware, with what it reads and the
 * route lacks.
 */
export type InitialAfterReusable<
	TInitial extends object,
	TContext extends object,
	TMiddleware extends AnyReusableMiddleware,
> = ExtendContext<TInitial, MissingContext<TContext, TMiddleware>>;

/** The context after reusable middleware, with what it reads and injects. */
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
