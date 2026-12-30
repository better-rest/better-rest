import type { ErrorStatusCheck } from "./routeBuilder.types.ts";

// Apart from `routeError()`, whose built-in error is created when its module
// loads, so bundlers would keep it in every client.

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
