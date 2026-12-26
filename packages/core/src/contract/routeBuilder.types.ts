import type { RouteErrorDefinition } from "./routeError.ts";
import type { RawResponses } from "./raw.ts";
import type {
	AbsolutePath,
	DefaultMeta,
	HttpMethod,
	OpenApiRouteOptions,
	RouteErrors,
	RouteMeta,
	RouteRequestDefinition,
} from "./routeDefinition.ts";
import type { EmptyObject, Merge } from "../utils/typeUtils.ts";
import type { PathParamNames } from "./path.ts";

export type BuilderState = {
	method: HttpMethod | undefined;
	path: AbsolutePath | undefined;
	prefix: AbsolutePath | undefined;
	request: object;
	responses: object;
	errors: RouteErrors;
	meta: RouteMeta | undefined;
	metaShape: object;
	openApi: boolean;
	omit: PropertyKey;
};

export type RootBuilderState = {
	method: undefined;
	path: undefined;
	prefix: undefined;
	request: EmptyObject;
	responses: EmptyObject;
	errors: EmptyObject;
	meta: undefined;
	metaShape: DefaultMeta;
	openApi: false;
	omit: never;
};

export type NextState<
	TState extends BuilderState,
	TChanges extends Partial<BuilderState>,
> = Omit<TState, keyof TChanges> & TChanges;

// A root builder's route is a `POST`, as at runtime.
export type DefaultMethod<TState extends BuilderState> =
	TState["method"] extends HttpMethod ? TState["method"] : "POST";

// `.meta()` needs a declared metadata shape.
export type OmittedMethods<TState extends BuilderState> =
	| TState["omit"]
	| (keyof TState["metaShape"] extends never ? "meta" : never);

// The methods stay on the type, so the error names what is wrong.
export type AvailableCheck<
	TState extends BuilderState,
	TMethod extends string,
> =
	TMethod extends OmittedMethods<TState>
		? { "~error": UnavailableReason<TState, TMethod> }
		: unknown;

type UnavailableReason<
	TState extends BuilderState,
	TMethod extends string,
> = TMethod extends "meta"
	? "Declare the metadata shape with $meta() before adding metadata."
	: TMethod extends "static"
		? "Routes with request input, path params or middleware cannot be static."
		: TMethod extends "prefix"
			? "Add the prefix before the method, whose path includes it."
			: TMethod extends "useBeforeValidation"
				? "Add middleware that runs before validation before .use(), as it runs."
				: TMethod extends "body"
					? "GET, HEAD and OPTIONS routes cannot define a body."
					: "post" extends TState["omit"]
						? "The route already has a method."
						: "GET, HEAD and OPTIONS routes cannot define a body.";

// Gives packages that extend the builder their own type back.
export interface BuilderKind {
	// `unknown` so applying a kind does not intersect the state with `BuilderState`.
	readonly state: unknown;
	readonly builder: unknown;
}

export type BuilderFor<
	TKind extends BuilderKind,
	TState extends BuilderState,
> = (TKind & { readonly state: TState })["builder"];

export type DefinitionFor<TState extends BuilderState> =
	TState["method"] extends HttpMethod
		? DefinitionWithMethod<TState, TState["method"]>
		: { readonly path: undefined };

export type DefinitionWithMethod<
	TState extends BuilderState,
	TMethod extends HttpMethod,
> = Merge<
	{
		readonly method: TMethod;
		readonly path: TState["path"];
	} & (keyof TState["request"] extends never
		? { request?: never }
		: { request: Merge<TState["request"]> }) & {
			responses: {
				[TStatus in keyof TState["responses"]]: Merge<
					TState["responses"][TStatus]
				>;
			};
		} & (keyof TState["errors"] extends never
			? EmptyObject
			: { errors: TState["errors"] }) &
		(TState["meta"] extends RouteMeta
			? { readonly meta: TState["meta"] }
			: EmptyObject) & {
			readonly metaShape?: TState["metaShape"];
		} & (TState["prefix"] extends AbsolutePath
			? { readonly prefix: TState["prefix"] }
			: EmptyObject) &
		(TState["openApi"] extends true
			? { readonly openApi: OpenApiRouteOptions }
			: EmptyObject)
>;

type HttpMethodName =
	| "get"
	| "post"
	| "put"
	| "patch"
	| "delete"
	| "head"
	| "options";

type JoinPrefix<
	TPrefix extends AbsolutePath | undefined,
	TPath extends AbsolutePath,
> = TPrefix extends AbsolutePath
	? TPath extends "/"
		? TPrefix
		: `${TPrefix}${TPath}`
	: TPath;

// The server builder's `.static()` completes routes without request input, so
// steps that add path params or request segments leave it out.
type StaticWithPath<TPath> = [PathParamNames<TPath>] extends [never]
	? never
	: "static";

export type WithPrefix<
	TState extends BuilderState,
	TPrefix extends AbsolutePath,
> = NextState<
	TState,
	{
		method: DefaultMethod<TState>;
		prefix: JoinPrefix<TState["prefix"], TPrefix>;
		omit: TState["omit"] | StaticWithPath<TPrefix>;
	}
>;

// GET, HEAD and OPTIONS routes cannot define a body, so they and `body` exclude
// each other. A method path includes the prefix, so no prefix can be added after
// it.
export type WithHttpMethod<
	TState extends BuilderState,
	TMethod extends HttpMethod,
	TPath extends AbsolutePath | undefined,
> = NextState<
	TState,
	{
		method: TMethod;
		path: TPath extends AbsolutePath
			? JoinPrefix<TState["prefix"], TPath>
			: undefined;
		omit:
			| TState["omit"]
			| HttpMethodName
			| "prefix"
			| (TMethod extends "GET" | "HEAD" | "OPTIONS" ? "body" : never)
			| StaticWithPath<TPath>;
	}
>;

type AppendRequest<
	TRequest,
	TKey extends keyof RouteRequestDefinition,
	TValue,
> = Omit<TRequest, TKey> &
	Record<
		TKey,
		TRequest extends Record<TKey, infer TCurrent extends readonly unknown[]>
			? readonly [...TCurrent, TValue]
			: readonly [TValue]
	>;

export type WithRequest<
	TState extends BuilderState,
	TKey extends "query" | "params" | "headers",
	TSchema,
> = NextState<
	TState,
	{
		method: DefaultMethod<TState>;
		omit: TState["omit"] | "static";
		request: AppendRequest<TState["request"], TKey, TSchema>;
	}
>;

export type WithBody<TState extends BuilderState, TSchema> = NextState<
	TState,
	{
		method: DefaultMethod<TState>;
		omit: TState["omit"] | "get" | "head" | "options" | "static";
		request: AppendRequest<TState["request"], "body", TSchema>;
	}
>;

export type WithMeta<
	TState extends BuilderState,
	TMeta extends RouteMeta,
> = NextState<
	TState,
	{
		method: DefaultMethod<TState>;
		meta: TState["meta"] extends RouteMeta
			? Merge<Omit<TState["meta"], keyof TMeta> & TMeta>
			: TMeta;
	}
>;

// Types from the new shape win for keys already in it, as with `$context()`.
export type WithMetaShape<
	TState extends BuilderState,
	TShape extends object,
> = NextState<
	TState,
	{ metaShape: Merge<Omit<TState["metaShape"], keyof TShape> & TShape> }
>;

type StatusFor<TOptions> = TOptions extends {
	status: infer TStatus extends number;
}
	? TStatus
	: 200;

// `noBody()` responses default to 204.
export type NoBodyOptions<TOptions> = TOptions extends { status: number }
	? TOptions
	: TOptions & { status: 204 };

type ResponseHeadersOption<TOptions> = TOptions extends {
	headers: infer THeaders;
}
	? { headers: THeaders }
	: EmptyObject;

export type WithResponse<
	TState extends BuilderState,
	TBody extends object,
	TOptions,
> = NextState<
	TState,
	{
		method: DefaultMethod<TState>;
		responses: TState["responses"] &
			Record<StatusFor<TOptions>, TBody & ResponseHeadersOption<TOptions>>;
	}
>;

export type WithRawResponse<TState extends BuilderState> = NextState<
	TState,
	{
		method: DefaultMethod<TState>;
		responses: RawResponses;
	}
>;

export type RawResponseCheck<TState extends BuilderState> =
	keyof TState["responses"] extends never
		? unknown
		: { "~error": "raw() must be a route's only response." };

export type AfterRawResponseCheck<TState extends BuilderState> =
	number extends keyof TState["responses"]
		? { "~error": "raw() must be a route's only response." }
		: unknown;

export type NewStatusCheck<TState extends BuilderState, TOptions> =
	StatusFor<TOptions> extends keyof TState["responses"]
		? { "~error": "The route already defines a response for this status." }
		: true extends IsNonSuccessStatus<StatusFor<TOptions>>
			? {
					"~error": "Response statuses are from 200 to 299. Define errors with .error(), and redirects and other statuses with .response(raw()).";
				}
			: unknown;

export type BodyStatusCheck<TOptions> =
	StatusFor<TOptions> extends 204 | 205
		? { "~error": "Statuses 204 and 205 have no body. Use noBody()." }
		: unknown;

type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";

// A widened `number` is checked at runtime instead.
export type IsNonSuccessStatus<TStatus extends number> = number extends TStatus
	? false
	: TStatus extends unknown
		? `${TStatus}` extends `2${Digit}${Digit}`
			? false
			: true
		: never;

export type ErrorStatusCheck<TOptions> = TOptions extends {
	status: infer TStatus extends number;
}
	? number extends TStatus
		? unknown
		: `${TStatus}` extends `${4 | 5}${Digit}${Digit}`
			? unknown
			: { "~error": "Error statuses are from 400 to 599." }
	: unknown;

export type WithError<
	TState extends BuilderState,
	TDefinition extends RouteErrorDefinition,
> = NextState<
	TState,
	{
		method: DefaultMethod<TState>;
		errors: Merge<
			Omit<TState["errors"], TDefinition["code"]> &
				Record<TDefinition["code"], TDefinition>
		>;
	}
>;
