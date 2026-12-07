import { routeError, type } from "@better-rest/core";
import { InternalServerError } from "@better-rest/core/contract";

// Defined in core, since error constructors throw it for invalid data.
export { InternalServerError };
import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";

/**
 * A Standard Schema issue from server request validation.
 *
 * @see {@link https://better-rest.vercel.app/docs/http-behavior/validation#requests}
 */
export type ValidationIssue = StandardSchemaV1.Issue;

/**
 * Standard Schema validation issues grouped by HTTP request location, sent as
 * the `data` of `REQUEST_VALIDATION_FAILED` errors.
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#built-in-errors}
 */
export type RequestValidationIssues = {
	body: readonly ValidationIssue[];
	query: readonly ValidationIssue[];
	params: readonly ValidationIssue[];
	headers: readonly ValidationIssue[];
};

/** Where a server response failed validation, kept in the error's `cause`. */
export type ResponseValidationLocation = "body" | "headers" | "stream" | "data";

/**
 * The built-in error sent when request validation fails, with the issues as
 * its `data`.
 *
 * @remarks Add it to a route with `.error()` for the client to type it.
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#built-in-errors}
 */
export const RequestValidationFailed = routeError("REQUEST_VALIDATION_FAILED", {
	status: 400,
	message: "Request validation failed.",
	data: type<RequestValidationIssues>(),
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
 * The built-in error sent when the request `Content-Type` of a route with a
 * body is not one its headers schema declares, or not `application/json` or
 * `multipart/form-data` when it declares none.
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
 * The built-in error `createApp` sends by default for requests that match no
 * route.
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
	location: ResponseValidationLocation,
	issues: readonly ValidationIssue[],
) => new InternalServerError({ cause: { location, issues } });
