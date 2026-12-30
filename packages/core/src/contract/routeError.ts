import { isThenable } from "../utils/isThenable.ts";
import type { LowercaseHeadersOptionCheck } from "./headers.ts";
import {
	isUncheckedSchema,
	type StandardSchemaV1,
} from "../standard-schema/index.ts";
import type { Merge } from "../utils/typeUtils.ts";
import type { ExtraHeaders, InferSchema } from "./request.ts";
import type { ResponseHeadersSchema } from "./response.ts";
import type { ErrorStatusCheck } from "./routeBuilder.types.ts";

/** Options of the `RouteError` constructor. */
export type RouteErrorOptions<
	TData = unknown,
	TStatus extends number = number,
	THeaders = Record<string, unknown>,
> = {
	/** @default 400 */
	status?: TStatus & ErrorStatusCheck<{ status: TStatus }>;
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
 * @see {@link https://better-rest.dev/docs/errors#whats-sent}
 * @see {@link https://better-rest.dev/docs/errors#what-a-call-rejects-with}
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

type ErrorCode<T> = unknown extends T
	? string
	: T extends RouteError<infer TCode>
		? TCode
		: never;

type ErrorWithCode<T, TCode extends string> = unknown extends T
	? T & RouteError<TCode>
	: Extract<T, { code: TCode }>;

/**
 * Checks whether an error is a `RouteError` with one of the codes, and types it
 * as the error the route defines with that code.
 *
 * @remarks Errors from `safe()` and TanStack Query carry the route's errors, so
 * only the codes it defines are accepted. A caught error is `unknown`, so any
 * code is accepted and its `data` stays `unknown`; cast it with
 * `InferClientError` to type it. To match every error response, use
 * `instanceof RouteError`.
 *
 * @example
 * ```ts
 * const { error } = await safe(client.posts.get({ params: { id: "1" } }));
 * if (isRouteError(error, "POST_NOT_FOUND")) {
 * 	console.log(error.data.id);
 * }
 * ```
 *
 * @see {@link https://better-rest.dev/docs/errors#handle-errors-on-the-client}
 */
export function isRouteError<T, TCode extends ErrorCode<T>>(
	error: T,
	code: TCode,
	...codes: TCode[]
): error is ErrorWithCode<T, TCode> {
	return (
		error instanceof RouteError &&
		(error.code === code || codes.includes(error.code as TCode))
	);
}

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
 * @see {@link https://better-rest.dev/docs/errors#define-and-throw}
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

// Without a schema, any headers are sent, as in responses.
type SchemaOption<TDefinition, TKey extends ErrorSchemaKey> =
	TDefinition extends Record<TKey, StandardSchemaV1>
		? Record<TKey, ErrorSchemaValue<TDefinition, TKey, "input", never>>
		: Pick<{ data?: never; headers?: ExtraHeaders }, TKey>;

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

type RouteErrorClass<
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
 * @see {@link https://better-rest.dev/docs/errors#outside-handlers}
 */
export function routeError<
	const TCode extends string,
	const TOptions extends RouteErrorDefinitionOptions | undefined = undefined,
>(
	code: TCode,
	options?: TOptions &
		LowercaseHeadersOptionCheck<TOptions> &
		ErrorStatusCheck<TOptions>,
): RouteErrorClassFor<TCode, TOptions> {
	const { status = 400, message, data, headers, description } = options ?? {};
	if (!Number.isInteger(status) || status < 400 || status > 599) {
		throw new RangeError(`Error status "${status}" must be from 400 to 599.`);
	}

	// Only the schemas to validate.
	const [dataSchema, headersSchema] = [data, headers].map((schema) =>
		schema && !isUncheckedSchema(schema) ? schema : undefined,
	);

	const validate = (
		schema: StandardSchemaV1,
		value: unknown,
		location: "data" | "headers",
	): StandardSchemaV1.Result<unknown> => {
		const result = schema["~standard"].validate(value);
		if (isThenable(result)) {
			throw new TypeError(
				`The ${location} schema of error "${code}" is asynchronous. Error schemas must be synchronous.`,
			);
		}
		return result;
	};

	// `data` is a field of the body, so its issues' paths start at the body.
	const inBody = (issue: StandardSchemaV1.Issue): StandardSchemaV1.Issue => ({
		...issue,
		path: ["data", ...(issue.path ?? [])],
	});

	return class extends RouteError {
		static readonly code = code;
		static readonly status = status;
		static readonly message = message;
		static readonly data = data;
		static readonly headers = headers;
		static readonly description = description;

		constructor(errorOptions: Omit<RouteErrorOptions, "status"> = {}) {
			const validData =
				dataSchema && validate(dataSchema, errorOptions.data, "data");
			// A headers schema is the contract for the error's headers, so its
			// output is sent even when no headers are passed.
			const givenHeaders = errorOptions.headers ?? (headers && {});
			const validHeaders =
				headersSchema && validate(headersSchema, givenHeaders, "headers");
			if (validData?.issues || validHeaders?.issues) {
				throw new InternalServerError({
					cause: {
						body: validData?.issues?.map(inBody) ?? [],
						headers: validHeaders?.issues ?? [],
					},
				});
			}
			const validated = {
				...errorOptions,
				status,
				message: errorOptions.message ?? message,
				data: validData ? validData.value : errorOptions.data,
				headers: (validHeaders ? validHeaders.value : givenHeaders) as
					| Record<string, unknown>
					| undefined,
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
 * @see {@link https://better-rest.dev/docs/errors#built-in-errors}
 */
export const InternalServerError = routeError("INTERNAL_SERVER_ERROR", {
	status: 500,
	message: "Internal server error.",
});
