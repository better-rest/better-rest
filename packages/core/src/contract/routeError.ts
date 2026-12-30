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
import { RouteError, type RouteErrorOptions } from "./routeErrorClass.ts";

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
