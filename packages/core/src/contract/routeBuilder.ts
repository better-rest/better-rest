import type {
	LowercaseHeadersCheck,
	LowercaseHeadersOptionCheck,
} from "./headers.ts";
import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import type { EmptyObject } from "../utils/typeUtils.ts";
import {
	joinPrefix,
	type NoTrailingSlashCheck,
	type RoutePathCheck,
} from "./path.ts";
import type {
	AbsolutePath,
	HttpMethod,
	OpenApiRouteOptions,
	RouteDefinition,
} from "./routeDefinition.ts";
import type { RecordSchema } from "./request.ts";
import { isNoBodyResponse, type NoBodyResponse } from "./noBody.ts";
import { isRawResponse, type RawResponse } from "./raw.ts";
import type { ResponseDefinition, ResponseOptions } from "./response.ts";
import { isSseResponse, sseSchema, type SseResponse } from "./sse.ts";
import {
	routeError,
	type AnyRouteErrorClass,
	type RouteErrorClassFor,
	type RouteErrorDefinitionOptions,
} from "./routeError.ts";
import type {
	AfterRawResponseCheck,
	BodyStatusCheck,
	BuilderFor,
	BuilderKind,
	BuilderState,
	DefinitionFor,
	NewStatusCheck,
	DefaultMethod,
	ErrorStatusCheck,
	NextState,
	NoBodyOptions,
	RawResponseCheck,
	RootBuilderState,
	WithBody,
	WithError,
	WithHttpMethod,
	WithMeta,
	WithMetaShape,
	AvailableCheck,
	WithPrefix,
	WithRequest,
	WithRawResponse,
	WithResponse,
} from "./routeBuilder.types.ts";

type RouteBuilderState = Partial<RouteDefinition>;

const mergeOpenApi = (
	current: OpenApiRouteOptions | undefined,
	next: OpenApiRouteOptions | undefined,
): OpenApiRouteOptions | undefined => {
	if (!current && !next) return undefined;
	return {
		...current,
		...next,
		tags: [...new Set([...(current?.tags ?? []), ...(next?.tags ?? [])])],
		extensions: { ...current?.extensions, ...next?.extensions },
	};
};

export const defaultRouteState = (
	state: RouteBuilderState,
): RouteBuilderState => ({
	method: "POST",
	path: undefined,
	responses: {},
	...state,
});

const httpState = (
	state: RouteBuilderState,
	method: HttpMethod,
	path: AbsolutePath | undefined,
): RouteBuilderState => ({
	...state,
	method,
	path: path === undefined ? undefined : joinPrefix(state.prefix, path),
	responses: { ...state.responses },
});

type OptionalKeys<T> = {
	[TKey in keyof T]-?: Record<never, never> extends Pick<T, TKey>
		? TKey
		: never;
}[keyof T];

// Path params are always present, so params schemas cannot make keys optional.
type RequiredParamsCheck<TSchema extends RecordSchema> = [
	OptionalKeys<StandardSchemaV1.InferInput<TSchema>>,
] extends [never]
	? unknown
	: { "~error": "Params schema keys cannot be optional." };

const addRequestSegment = (
	state: RouteBuilderState,
	segment: "body" | "query" | "params" | "headers",
	schema: StandardSchemaV1,
): RouteBuilderState => ({
	...state,
	request: {
		...state.request,
		[segment]: [...(state.request?.[segment] ?? []), schema],
	},
});

const addResponse = (
	state: RouteBuilderState,
	status: number,
	schema: ResponseDefinition,
): RouteBuilderState => {
	// Errors are defined with `.error()`, so responses are successful.
	if (!Number.isInteger(status) || status < 200 || status > 299) {
		throw new Error(`Response status "${status}" must be from 200 to 299.`);
	}
	if ((status === 204 || status === 205) && (schema.body || schema.sse)) {
		throw new Error(`Response status "${status}" can't have a body.`);
	}
	if (state.responses?.[status]) {
		throw new Error(`Response status "${status}" has already been defined.`);
	}
	return {
		...state,
		responses: { ...state.responses, [status]: schema },
	};
};

// Shared bases may add the same definition a route adds again.
const addError = (
	state: RouteBuilderState,
	definition: AnyRouteErrorClass,
): RouteBuilderState => {
	const defined = state.errors?.[definition.code];
	if (defined === definition) return state;
	if (defined) {
		throw new Error(
			`Error code "${definition.code}" has already been defined.`,
		);
	}
	return {
		...state,
		errors: { ...state.errors, [definition.code]: definition },
	};
};

export interface RouteBuilderKind extends BuilderKind {
	readonly builder: this["state"] extends infer TState extends BuilderState
		? RouteBuilder<TState>
		: never;
}

// The `[T] extends [unknown] ? ... : never` return types wait for the call's
// type arguments. Otherwise TypeScript also instantiates the return type for
// each builder state on its own. Only shared builders such as `route` reuse
// that work, so methods mostly called on a route's own builder defer it.
export class RouteBuilder<
	TState extends BuilderState = RootBuilderState,
	TKind extends BuilderKind = RouteBuilderKind,
> {
	readonly "~betterrest": DefinitionFor<TState>;

	constructor(state: RouteBuilderState = {}) {
		this["~betterrest"] = { ...state } as DefinitionFor<TState>;
	}

	// Typed as `never` so each builder method returns its declared type.
	protected clone(state: RouteBuilderState): never {
		return new RouteBuilder(state) as never;
	}

	/** Prepends a path prefix to the route path, before a method is selected. @see {@link https://better-rest.dev/docs/route-builder#stacking-calls} */
	prefix<const TPrefix extends AbsolutePath>(
		this: AvailableCheck<TState, "prefix"> & this,
		prefix: TPrefix & NoTrailingSlashCheck<TPrefix>,
	): BuilderFor<TKind, WithPrefix<TState, TPrefix>> {
		const state = defaultRouteState(this["~betterrest"]);
		return this.clone({ ...state, prefix: joinPrefix(state.prefix, prefix) });
	}

	/** Defines a GET route. @see {@link https://better-rest.dev/docs/route-builder} */
	get<const TPath extends AbsolutePath | undefined = undefined>(
		this: AvailableCheck<TState, "get"> & this,
		path?: TPath & RoutePathCheck<TPath>,
	): BuilderFor<TKind, WithHttpMethod<TState, "GET", TPath>> {
		return this.clone(httpState(this["~betterrest"], "GET", path));
	}

	/** Defines a POST route. @see {@link https://better-rest.dev/docs/route-builder} */
	post<const TPath extends AbsolutePath | undefined = undefined>(
		this: AvailableCheck<TState, "post"> & this,
		path?: TPath & RoutePathCheck<TPath>,
	): BuilderFor<TKind, WithHttpMethod<TState, "POST", TPath>> {
		return this.clone(httpState(this["~betterrest"], "POST", path));
	}

	/** Defines a PUT route. @see {@link https://better-rest.dev/docs/route-builder} */
	put<const TPath extends AbsolutePath | undefined = undefined>(
		this: AvailableCheck<TState, "put"> & this,
		path?: TPath & RoutePathCheck<TPath>,
	): BuilderFor<TKind, WithHttpMethod<TState, "PUT", TPath>> {
		return this.clone(httpState(this["~betterrest"], "PUT", path));
	}

	/** Defines a PATCH route. @see {@link https://better-rest.dev/docs/route-builder} */
	patch<const TPath extends AbsolutePath | undefined = undefined>(
		this: AvailableCheck<TState, "patch"> & this,
		path?: TPath & RoutePathCheck<TPath>,
	): BuilderFor<TKind, WithHttpMethod<TState, "PATCH", TPath>> {
		return this.clone(httpState(this["~betterrest"], "PATCH", path));
	}

	/** Defines a DELETE route. @see {@link https://better-rest.dev/docs/route-builder} */
	delete<const TPath extends AbsolutePath | undefined = undefined>(
		this: AvailableCheck<TState, "delete"> & this,
		path?: TPath & RoutePathCheck<TPath>,
	): BuilderFor<TKind, WithHttpMethod<TState, "DELETE", TPath>> {
		return this.clone(httpState(this["~betterrest"], "DELETE", path));
	}

	/** Defines a HEAD route, instead of answering HEAD with the GET route. @see {@link https://better-rest.dev/docs/route-builder} */
	head<const TPath extends AbsolutePath | undefined = undefined>(
		this: AvailableCheck<TState, "head"> & this,
		path?: TPath & RoutePathCheck<TPath>,
	): BuilderFor<TKind, WithHttpMethod<TState, "HEAD", TPath>> {
		return this.clone(httpState(this["~betterrest"], "HEAD", path));
	}

	/** Defines an OPTIONS route, such as to answer CORS preflights. @see {@link https://better-rest.dev/docs/route-builder} */
	options<const TPath extends AbsolutePath | undefined = undefined>(
		this: AvailableCheck<TState, "options"> & this,
		path?: TPath & RoutePathCheck<TPath>,
	): BuilderFor<TKind, WithHttpMethod<TState, "OPTIONS", TPath>> {
		return this.clone(httpState(this["~betterrest"], "OPTIONS", path));
	}

	/** Defines the request body, which is JSON or `multipart/form-data` unless the headers schema declares a `content-type`. @see {@link https://better-rest.dev/docs/route-builder#request} */
	body<const TSchema extends StandardSchemaV1>(
		this: AvailableCheck<TState, "body"> & this,
		schema: TSchema,
	): BuilderFor<TKind, WithBody<TState, TSchema>> {
		return this.clone(
			addRequestSegment(defaultRouteState(this["~betterrest"]), "body", schema),
		);
	}

	/** Defines request headers. @see {@link https://better-rest.dev/docs/route-builder#request} */
	headers<const TSchema extends RecordSchema>(
		schema: TSchema & LowercaseHeadersCheck<TSchema>,
	): BuilderFor<TKind, WithRequest<TState, "headers", TSchema>> {
		return this.clone(
			addRequestSegment(
				defaultRouteState(this["~betterrest"]),
				"headers",
				schema,
			),
		);
	}

	/** Defines URL query parameters. @see {@link https://better-rest.dev/docs/route-builder#request} */
	query<const TSchema extends RecordSchema>(
		schema: TSchema,
	): BuilderFor<TKind, WithRequest<TState, "query", TSchema>> {
		return this.clone(
			addRequestSegment(
				defaultRouteState(this["~betterrest"]),
				"query",
				schema,
			),
		);
	}

	/** Defines path parameters. @see {@link https://better-rest.dev/docs/route-builder#request} */
	params<const TSchema extends RecordSchema>(
		schema: TSchema & RequiredParamsCheck<TSchema>,
	): BuilderFor<TKind, WithRequest<TState, "params", TSchema>> {
		return this.clone(
			addRequestSegment(
				defaultRouteState(this["~betterrest"]),
				"params",
				schema,
			),
		);
	}

	/** Declares the metadata shape that `.meta()` values must match. @see {@link https://better-rest.dev/docs/middleware-and-context#metadata} */
	$meta<TShape extends object>(): [TShape] extends [unknown]
		? BuilderFor<TKind, WithMetaShape<TState, TShape>>
		: never {
		return this as never;
	}

	/** Adds metadata, merged with earlier metadata. @see {@link https://better-rest.dev/docs/middleware-and-context#metadata} */
	meta<const TMeta extends Partial<TState["metaShape"]>>(
		this: AvailableCheck<TState, "meta"> & this,
		meta: TMeta,
	): [TMeta] extends [unknown]
		? BuilderFor<TKind, WithMeta<TState, TMeta>>
		: never {
		const state = defaultRouteState(this["~betterrest"]);
		return this.clone({
			...state,
			meta: { ...state.meta, ...meta },
		});
	}

	/** Sets OpenAPI operation fields. Repeated calls merge `tags` and `extensions` and replace the other fields. @see {@link https://better-rest.dev/docs/openapi#describe-routes} */
	openAPI(
		openApi: OpenApiRouteOptions,
	): BuilderFor<
		TKind,
		NextState<TState, { method: DefaultMethod<TState>; openApi: true }>
	> {
		const state = defaultRouteState(this["~betterrest"]);
		return this.clone({
			...state,
			openApi: mergeOpenApi(state.openApi, openApi),
		});
	}

	/** Defines a successful response, JSON unless its headers declare a `content-type`. The status defaults to 200. @see {@link https://better-rest.dev/docs/route-builder#defined-responses} */
	response<
		const TSchema extends StandardSchemaV1,
		const TOptions extends ResponseOptions | undefined = undefined,
	>(
		schema: TSchema &
			AfterRawResponseCheck<TState> &
			NewStatusCheck<TState, TOptions> &
			BodyStatusCheck<TOptions>,
		options?: TOptions & LowercaseHeadersOptionCheck<TOptions>,
	): [TSchema] extends [unknown]
		? BuilderFor<TKind, WithResponse<TState, { body: TSchema }, TOptions>>
		: never;
	/** Defines a successful Server-Sent Event stream response with `sse(schema)`. The status defaults to 200. @see {@link https://better-rest.dev/docs/server-sent-events} */
	response<
		const TSchema extends StandardSchemaV1,
		const TOptions extends ResponseOptions | undefined = undefined,
	>(
		stream: SseResponse<TSchema> &
			AfterRawResponseCheck<TState> &
			NewStatusCheck<TState, TOptions> &
			BodyStatusCheck<TOptions>,
		options?: TOptions & LowercaseHeadersOptionCheck<TOptions>,
	): [TSchema] extends [unknown]
		? BuilderFor<TKind, WithResponse<TState, { sse: TSchema }, TOptions>>
		: never;
	/** Defines a successful response without a body with `noBody()`. The status defaults to 204. @see {@link https://better-rest.dev/docs/route-builder#no-content-responses} */
	response<const TOptions extends ResponseOptions = EmptyObject>(
		noBody: NoBodyResponse &
			AfterRawResponseCheck<TState> &
			NewStatusCheck<TState, NoBodyOptions<TOptions>>,
		options?: TOptions & LowercaseHeadersOptionCheck<TOptions>,
	): [TOptions] extends [unknown]
		? BuilderFor<
				TKind,
				WithResponse<TState, EmptyObject, NoBodyOptions<TOptions>>
			>
		: never;
	/** Declares that the handler returns a Fetch `Response`, which is sent as it is. @see {@link https://better-rest.dev/docs/route-builder#raw-responses} */
	response(
		raw: RawResponse & RawResponseCheck<TState>,
		options?: Pick<ResponseOptions, "description">,
	): BuilderFor<TKind, WithRawResponse<TState>>;
	response(
		body: StandardSchemaV1 | SseResponse | NoBodyResponse | RawResponse,
		options: ResponseOptions = {},
	): never {
		const state = defaultRouteState(this["~betterrest"]);
		if (isRawResponse(body)) return this.clone({ ...state, raw: options });
		if (isNoBodyResponse(body)) {
			const { status = 204, ...definition } = options;
			return this.clone(addResponse(state, status, definition));
		}
		const { status = 200, ...definition } = options;
		return this.clone(
			addResponse(state, status, {
				...definition,
				...(isSseResponse(body) ? { sse: sseSchema(body) } : { body }),
			}),
		);
	}

	/** Adds an error defined with `routeError`. @see {@link https://better-rest.dev/docs/errors#define-and-throw} */
	error<const TDefinition extends AnyRouteErrorClass>(
		definition: TDefinition,
	): [TDefinition] extends [unknown]
		? BuilderFor<TKind, WithError<TState, TDefinition>>
		: never;
	/** Adds an error, the same as adding `routeError(code, options)`. The status defaults to 400. @see {@link https://better-rest.dev/docs/errors#define-and-throw} */
	error<
		const TCode extends string,
		const TOptions extends RouteErrorDefinitionOptions | undefined = undefined,
	>(
		code: TCode,
		options?: TOptions &
			LowercaseHeadersOptionCheck<TOptions> &
			ErrorStatusCheck<TOptions>,
	): [TCode] extends [unknown]
		? BuilderFor<TKind, WithError<TState, RouteErrorClassFor<TCode, TOptions>>>
		: never;
	error(
		definitionOrCode: AnyRouteErrorClass | string,
		options?: RouteErrorDefinitionOptions,
	): never {
		return this.clone(
			addError(
				defaultRouteState(this["~betterrest"]),
				typeof definitionOrCode === "string"
					? routeError(definitionOrCode, options)
					: definitionOrCode,
			),
		);
	}
}

/**
 * Builds contract-first routes.
 *
 * @remarks Every call returns a new builder, so you can use a partial route as
 * a base.
 *
 * @see {@link https://better-rest.dev/docs/contract-first}
 * @see {@link https://better-rest.dev/docs/route-builder}
 */
export const route: BuilderFor<RouteBuilderKind, RootBuilderState> =
	new RouteBuilder();
