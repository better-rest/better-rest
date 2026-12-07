import type {
	ResponseHeadersSchema,
	RouteDefinition,
} from "@better-rest/core/contract";
import {
	type StandardSchemaV1,
	validateStandardSchema,
} from "@better-rest/core/standard-schema";
import type { MaybePromise } from "@better-rest/core/utils";
import { allMaybePromise, mapMaybePromise } from "./maybePromise.ts";
import { isSseServerEvent } from "./sse.ts";
import {
	RequestValidationFailed,
	responseValidationFailed,
	type ResponseValidationLocation,
} from "./errors.ts";

export type RequestSegments = {
	body?: unknown;
	query?: Record<string, unknown>;
	params?: unknown;
	headers?: Record<string, string | undefined>;
};

type SegmentValidationResult = {
	data: unknown;
	errors: readonly StandardSchemaV1.Issue[];
};

const noIssues: readonly StandardSchemaV1.Issue[] = [];

const skippedSegment: SegmentValidationResult = {
	data: undefined,
	errors: noIssues,
};

const noArrayKeys: ReadonlySet<string> = new Set();

const setQueryValue = (
	data: Record<string, unknown>,
	arrayKeys: ReadonlySet<string>,
	wireKey: string,
	value: string,
) => {
	const isMarked = wireKey.endsWith("[]");
	const key = isMarked ? wireKey.slice(0, -2) : wireKey;
	if (!isMarked && !arrayKeys.has(key)) {
		data[key] = value;
		return;
	}
	const current = data[key];
	if (Array.isArray(current)) current.push(value);
	else data[key] = [value];
};

/**
 * Keys ending in `[]`, and the array keys with or without it, collect arrays.
 * Other repeated keys keep the last value.
 */
export function parseQuery(
	search: string,
	arrayKeys = noArrayKeys,
): Record<string, unknown> {
	// Without a prototype, a `__proto__` key is an ordinary key, and fields the
	// query doesn't contain read as undefined instead of inherited values.
	const data: Record<string, unknown> = Object.create(null);
	// Only encoded queries need `URLSearchParams` to decode them.
	if (search.includes("%") || search.includes("+")) {
		new URLSearchParams(search).forEach((value, wireKey) =>
			setQueryValue(data, arrayKeys, wireKey, value),
		);
		return data;
	}

	// Scanned in place, without an array of pairs.
	let start = 0;
	while (start < search.length) {
		let end = search.indexOf("&", start);
		if (end === -1) end = search.length;
		if (end > start) {
			const separator = search.indexOf("=", start);
			if (separator === -1 || separator > end) {
				setQueryValue(data, arrayKeys, search.slice(start, end), "");
			} else {
				setQueryValue(
					data,
					arrayKeys,
					search.slice(start, separator),
					search.slice(separator + 1, end),
				);
			}
		}
		start = end + 1;
	}
	return data;
}

const hasSchemas = (
	schemas: readonly StandardSchemaV1[] | undefined,
): schemas is readonly StandardSchemaV1[] =>
	schemas !== undefined && schemas.length > 0;

const toSegmentValidationResult = (
	result: StandardSchemaV1.Result<unknown>,
): SegmentValidationResult =>
	result.issues
		? { data: undefined, errors: result.issues }
		: { data: result.value, errors: noIssues };

// Schemas run in order and stay synchronous until one returns a promise.
const validateStackedRequestSegment = (
	schemas: readonly StandardSchemaV1[],
	input: unknown,
	index = 0,
	merged: Record<string, unknown> = {},
): MaybePromise<SegmentValidationResult> => {
	if (index === schemas.length) return { data: merged, errors: noIssues };

	return mapMaybePromise(
		validateStandardSchema(schemas[index]!, input),
		(result) => {
			if (result.issues) return { data: undefined, errors: result.issues };
			if (typeof result.value !== "object" || result.value === null) {
				throw new Error("Stacked request schema outputs must be objects.");
			}
			return validateStackedRequestSegment(schemas, input, index + 1, {
				...merged,
				...result.value,
			});
		},
	);
};

const validateRequestSegment = (
	schemas: readonly StandardSchemaV1[] | undefined,
	input: unknown,
): MaybePromise<SegmentValidationResult> => {
	if (!hasSchemas(schemas)) return skippedSegment;
	if (schemas.length > 1) return validateStackedRequestSegment(schemas, input);

	return mapMaybePromise(
		validateStandardSchema(schemas[0], input),
		toSegmentValidationResult,
	);
};

type RequestSegmentValues = Record<
	"body" | "query" | "params" | "headers",
	unknown
>;

const toValidatedRequest = ([
	body,
	query,
	params,
	headers,
]: readonly SegmentValidationResult[]): RequestSegmentValues => {
	if (
		body.errors.length > 0 ||
		query.errors.length > 0 ||
		params.errors.length > 0 ||
		headers.errors.length > 0
	) {
		throw new RequestValidationFailed({
			data: {
				body: body.errors,
				query: query.errors,
				params: params.errors,
				headers: headers.errors,
			},
		});
	}
	return {
		body: body.data,
		query: query.data,
		params: params.data,
		headers: headers.data,
	};
};

const noRequestSegments: RequestSegmentValues = {
	body: undefined,
	query: undefined,
	params: undefined,
	headers: undefined,
};

/**
 * Validates request headers alone, before the body is decoded, since they
 * declare its content type. Throws like {@link validateRequestSegments}.
 */
export function validateRequestHeaders(
	route: RouteDefinition,
	headers: Record<string, string | undefined>,
): MaybePromise<unknown> {
	return mapMaybePromise(
		validateRequestSegment(route.request?.headers, headers),
		(result) => {
			if (result.errors.length === 0) return result.data;
			throw new RequestValidationFailed({
				data: {
					body: noIssues,
					query: noIssues,
					params: noIssues,
					headers: result.errors,
				},
			});
		},
	);
}

/**
 * Segments the route does not define are ignored, except params, which pass
 * through without a schema. Headers already validated are passed through.
 */
export function validateRequestSegments(
	route: RouteDefinition,
	segments: RequestSegments,
	headersValidated = false,
): MaybePromise<RequestSegmentValues> {
	const requestSchemas = route.request;
	if (!requestSchemas) {
		return segments.params === undefined
			? noRequestSegments
			: { ...noRequestSegments, params: segments.params };
	}
	return mapMaybePromise(
		allMaybePromise([
			validateRequestSegment(requestSchemas.body, segments.body),
			validateRequestSegment(requestSchemas.query, segments.query),
			// Params of dynamic path segments without a schema are passed as strings.
			hasSchemas(requestSchemas.params)
				? validateRequestSegment(requestSchemas.params, segments.params)
				: { data: segments.params, errors: noIssues },
			headersValidated
				? { data: segments.headers, errors: noIssues }
				: validateRequestSegment(requestSchemas.headers, segments.headers),
		]),
		toValidatedRequest,
	);
}

export const validateResponseValue = (
	schema: StandardSchemaV1 | undefined,
	value: unknown,
	location: Exclude<ResponseValidationLocation, "headers">,
): MaybePromise<unknown> => {
	if (!schema) return value;

	return mapMaybePromise(validateStandardSchema(schema, value), (result) => {
		if (result.issues) {
			throw responseValidationFailed(location, result.issues);
		}
		return result.value;
	});
};

// A response without a headers schema declares no contract for its headers,
// so it sends the headers it was given. With one, the schema's output is sent.
export const validateResponseHeaders = (
	schema: ResponseHeadersSchema | undefined,
	headers: Record<string, unknown> | undefined,
): MaybePromise<Record<string, unknown> | undefined> => {
	if (!schema) return headers;

	return mapMaybePromise(
		validateStandardSchema(schema, headers ?? {}),
		(result) => {
			if (result.issues) {
				throw responseValidationFailed("headers", result.issues);
			}
			return result.value;
		},
	);
};

export async function* validateResponseStreamChunks(
	body: AsyncIterable<unknown>,
	schema: StandardSchemaV1,
) {
	for await (const chunk of body) {
		if (isSseServerEvent(chunk)) {
			yield {
				...chunk,
				data: await validateResponseValue(schema, chunk.data, "stream"),
			};
		} else {
			yield await validateResponseValue(schema, chunk, "stream");
		}
	}
}
