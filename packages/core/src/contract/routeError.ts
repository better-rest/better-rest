import type { LowercaseHeadersOptionCheck } from "./headers.ts";
import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import type { Merge } from "../utils/typeUtils.ts";
import type { InferSchema } from "./request.ts";
import type { ResponseHeadersSchema } from "./response.ts";
import type { ClientTypeSource, DefinedErrorIn } from "../client/response.ts";

/** Options of the `RouteError` constructor. */
export type RouteErrorOptions<
	TData = unknown,
	TStatus extends number = number,
	THeaders = Record<string, unknown>,
> = {
	/** @default 400 */
	status?: TStatus;
	/** @default The error code. */
	message?: string;
	data?: TData;
	headers?: THeaders;
	/** `Set-Cookie` header values, each sent as its own header. */
	cookies?: readonly string[];
	cause?: unknown;
};

/**
 * An error sent as an HTTP error response, or received as one.
 *
 * @remarks It's sent as JSON with its `code`, `message` and `data`, and its
 * status and headers. `cause` is never sent.
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#whats-sent}
 * @see {@link https://better-rest.vercel.app/docs/errors#what-a-call-rejects-with}
 */
export class RouteError<
	TCode extends string = string,
	TData = unknown,
	TStatus extends number = number,
	THeaders = Record<string, unknown>,
> extends Error {
	override readonly name = "RouteError";
	/** Identifies the error. Routes define each code at most once. */
	readonly code: TCode;
	/** The HTTP status of the error response. */
	readonly status: TStatus;
	/** The value of the `data` field, or `undefined` without one. */
	readonly data: TData;
	/** Error response headers. */
	readonly headers: THeaders;
	/** `Set-Cookie` values. Always empty in browsers. */
	readonly cookies: readonly string[];
	/** On the client, whether the route defines this code with this status. */
	readonly isDefined: boolean = false;

	constructor(
		code: TCode,
		options: RouteErrorOptions<TData, TStatus, THeaders> = {},
	) {
		super(options.message ?? code, { cause: options.cause });
		this.code = code;
		this.status = options.status ?? (400 as TStatus);
		this.data = options.data as TData;
		this.headers = options.headers ?? ({} as THeaders);
		this.cookies = options.cookies ?? [];
	}
}

/**
 * Checks whether an error is one the route defines, and types it.
 *
 * @remarks Errors from `safe()` and TanStack Query carry the route's errors. A
 * caught error is `unknown`, so pass the client route or tree it can come from
 * as `source`. Only its type is read. To match errors the route doesn't define,
 * use `instanceof RouteError`.
 *
 * @example
 * ```ts
 * const { error } = await safe(client.posts.get({ params: { id: "1" } }));
 * if (isDefinedError(error) && error.code === "POST_NOT_FOUND") {
 * 	console.log(error.data.id);
 * }
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#handle-errors-on-the-client}
 */
export function isDefinedError<T>(
	error: T,
): error is unknown extends T ? T & RouteError : Extract<T, RouteError>;
export function isDefinedError<TSource extends ClientTypeSource>(
	error: unknown,
	source: TSource,
): error is DefinedErrorIn<TSource>;
export function isDefinedError(error: unknown): boolean {
	return error instanceof RouteError && error.isDefined;
}

export const markDefined = <T extends RouteError>(error: T): T => {
	(error as { isDefined: boolean }).isDefined = true;
	return error;
};

export type RouteErrorDefinition = {
	readonly code: string;
	readonly status: number;
	readonly message?: string;
	readonly data?: StandardSchemaV1;
	readonly headers?: ResponseHeadersSchema;
	readonly description?: string;
};

/**
 * Options of `routeError` and the route builder's `.error()`.
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#define-and-throw}
 */
export type RouteErrorDefinitionOptions = {
	/** From 400 to 599. Defaults to `400`. */
	status?: number;
	/** Default message. Defaults to the code. */
	message?: string;
	/** Schema of the error's `data` field. */
	data?: StandardSchemaV1;
	/** Schema of its response headers. */
	headers?: ResponseHeadersSchema;
	/** Describes the error in OpenAPI. */
	description?: string;
};

type ErrorSchemaKey = "data" | "headers";

export type ErrorSchemaValue<
	TDefinition,
	TKey extends ErrorSchemaKey,
	TIO extends "input" | "output",
	TMissing,
> =
	TDefinition extends Record<TKey, infer TSchema extends StandardSchemaV1>
		? InferSchema<TSchema, TIO>
		: TMissing;

type SchemaOption<TDefinition, TKey extends ErrorSchemaKey> =
	TDefinition extends Record<TKey, StandardSchemaV1>
		? Record<TKey, ErrorSchemaValue<TDefinition, TKey, "input", never>>
		: Partial<Record<TKey, never>>;

type ConstructOptions<TDefinition> = Merge<
	Pick<RouteErrorOptions, "message" | "cookies" | "cause"> &
		SchemaOption<TDefinition, "data"> &
		SchemaOption<TDefinition, "headers">
>;

type ConstructArgs<TDefinition> = TDefinition extends
	| { data: StandardSchemaV1 }
	| { headers: StandardSchemaV1 }
	? [options: ConstructOptions<TDefinition>]
	: [options?: ConstructOptions<TDefinition>];

export type RouteErrorClass<
	TCode extends string = string,
	TDefinition extends { status: number } = { status: number },
> = {
	new (
		...args: ConstructArgs<TDefinition>
	): RouteError<
		TCode,
		ErrorSchemaValue<TDefinition, "data", "output", undefined>,
		TDefinition["status"],
		ErrorSchemaValue<TDefinition, "headers", "output", Record<string, unknown>>
	>;
	readonly code: TCode;
} & TDefinition;

export type AnyRouteErrorClass = (abstract new (
	...args: never[]
) => RouteError) &
	RouteErrorDefinition;

export type RouteErrorClassFor<
	TCode extends string,
	TOptions extends RouteErrorDefinitionOptions | undefined,
> = RouteErrorClass<
	TCode,
	{
		status: TOptions extends { status: infer TStatus extends number }
			? TStatus
			: 400;
	} & Pick<
		NonNullable<TOptions>,
		Extract<keyof NonNullable<TOptions>, "data" | "headers">
	>
>;

/**
 * Defines an error once, to add to routes with `.error()` and throw from any
 * code with `new`.
 *
 * @remarks Creating an error validates its `data` and headers, which are
 * required when the definition has schemas for them. If they're invalid, an
 * `INTERNAL_SERVER_ERROR` is thrown instead. The schemas must be synchronous.
 *
 * @example
 * ```ts
 * const UserNotFound = routeError("USER_NOT_FOUND", {
 * 	status: 404,
 * 	data: z.object({ id: z.string() }),
 * });
 *
 * throw new UserNotFound({ data: { id: "42" } });
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#outside-handlers}
 */
export function routeError<
	const TCode extends string,
	const TOptions extends RouteErrorDefinitionOptions | undefined = undefined,
>(
	code: TCode,
	options?: TOptions & LowercaseHeadersOptionCheck<TOptions>,
): RouteErrorClassFor<TCode, TOptions> {
	const { status = 400, message, data, headers, description } = options ?? {};
	if (!Number.isInteger(status) || status < 400 || status > 599) {
		throw new Error(`Error status "${status}" must be from 400 to 599.`);
	}

	const validate = (
		schema: StandardSchemaV1 | undefined,
		value: unknown,
		location: "data" | "headers",
	) => {
		if (!schema) return value;
		const result = schema["~standard"].validate(value);
		if (result instanceof Promise) {
			throw new TypeError(
				`The ${location} schema of error "${code}" is asynchronous. Error schemas must be synchronous.`,
			);
		}
		if (result.issues) {
			throw new InternalServerError({
				cause: { location, issues: result.issues },
			});
		}
		return result.value;
	};

	return class extends RouteError {
		static readonly code = code;
		static readonly status = status;
		static readonly message = message;
		static readonly data = data;
		static readonly headers = headers;
		static readonly description = description;

		constructor(errorOptions: Omit<RouteErrorOptions, "status"> = {}) {
			const validated = {
				...errorOptions,
				status,
				message: errorOptions.message ?? message,
				data: validate(data, errorOptions.data, "data"),
				// A headers schema is the contract for the error's headers, so its
				// output is sent even when no headers are passed.
				headers: (headers
					? validate(headers, errorOptions.headers ?? {}, "headers")
					: errorOptions.headers) as Record<string, unknown> | undefined,
			};
			// A 4xx error is an expected outcome, so it skips the stack trace, which is
			// slow to capture.
			const { stackTraceLimit } = Error;
			if (status < 500) Error.stackTraceLimit = 0;
			try {
				super(code, validated);
			} finally {
				Error.stackTraceLimit = stackTraceLimit;
			}
		}
	} as never;
}

/**
 * The built-in error sent when a response fails validation, or when `createApp`
 * catches a thrown value that isn't a `RouteError`.
 *
 * @remarks Add it to a route with `.error()` for the client to type it.
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#built-in-errors}
 */
export const InternalServerError = routeError("INTERNAL_SERVER_ERROR", {
	status: 500,
	message: "Internal server error.",
});
