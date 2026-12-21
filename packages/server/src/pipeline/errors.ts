import { routeError } from "@better-rest/core";
import { InternalServerError } from "@better-rest/core/contract";

// Defined in core, since error constructors throw it for invalid data.
export { InternalServerError };
import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";

/** An issue of a request that failed validation. */
export type ValidationIssue = StandardSchemaV1.Issue;

/**
 * The issues of a request that failed validation, by `body`, `query`, `params`
 * and `headers`, as the schemas reported them. The `cause` of
 * `REQUEST_VALIDATION_FAILED`.
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#built-in-errors}
 */
export class RequestValidationIssues {
	/** The issues of the body. */
	readonly body: readonly ValidationIssue[];
	/** The issues of the query. */
	readonly query: readonly ValidationIssue[];
	/** The issues of the params. */
	readonly params: readonly ValidationIssue[];
	/** The issues of the headers. */
	readonly headers: readonly ValidationIssue[];

	constructor(issues: {
		body: readonly ValidationIssue[];
		query: readonly ValidationIssue[];
		params: readonly ValidationIssue[];
		headers: readonly ValidationIssue[];
	}) {
		this.body = issues.body;
		this.query = issues.query;
		this.params = issues.params;
		this.headers = issues.headers;
	}
}

/**
 * The issues of a request that failed validation, by part, with only each
 * issue's `message` and the keys of its `path`.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/interceptors#send-validation-issues}
 */
export type SentRequestValidationIssues = {
	[TPart in keyof RequestValidationIssues]: {
		message: string;
		path?: PropertyKey[];
	}[];
};

const toSentIssue = ({ message, path }: ValidationIssue) => ({
	message,
	path: path?.map((item) => (typeof item === "object" ? item.key : item)),
});

/**
 * Keeps only the `message` and the keys of the `path` of each issue, which can
 * be sent to the client.
 *
 * @remarks Issues are what the schema library reports, so they can hold the
 * input and values JSON can't encode, such as a bigint. Some messages quote
 * the input too.
 *
 * @see {@link https://better-rest.vercel.app/docs/server/interceptors#send-validation-issues}
 */
export function toSentIssues(
	issues: RequestValidationIssues,
): SentRequestValidationIssues {
	return {
		body: issues.body.map(toSentIssue),
		query: issues.query.map(toSentIssue),
		params: issues.params.map(toSentIssue),
		headers: issues.headers.map(toSentIssue),
	};
}

/**
 * The built-in error sent when request validation fails. The issues are its
 * `cause`, which isn't sent.
 *
 * @remarks Add it to a route with `.error()` for the client to type it.
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#built-in-errors}
 */
export const RequestValidationFailed = routeError("REQUEST_VALIDATION_FAILED", {
	status: 400,
	message: "Request validation failed.",
});

/**
 * The built-in error sent when the request body cannot be decoded.
 *
 * @remarks Add it to a route with `.error()` for the client to type it.
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#built-in-errors}
 */
export const MalformedRequestBody = routeError("MALFORMED_REQUEST_BODY", {
	status: 400,
	message: "Invalid request body.",
});

/**
 * The built-in error sent when the route doesn't accept the request's content
 * type.
 *
 * @remarks Add it to a route with `.error()` for the client to type it.
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#built-in-errors}
 */
export const UnsupportedMediaType = routeError("UNSUPPORTED_MEDIA_TYPE", {
	status: 415,
	message: "Unsupported request body content type.",
});

/**
 * The built-in error `createApp` sends when no route matches.
 *
 * @remarks Add it to a route with `.error()` for the client to type it.
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#built-in-errors}
 */
export const NotFound = routeError("NOT_FOUND", {
	status: 404,
	message: "Not found.",
});

// An invalid response is a server bug, so clients receive an internal error.
// Issues stay in `cause`, which is never sent.
export const responseValidationFailed = (
	body: readonly ValidationIssue[] = [],
	headers: readonly ValidationIssue[] = [],
) => new InternalServerError({ cause: { body, headers } });
