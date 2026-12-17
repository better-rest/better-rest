import type {
	ResponseHeadersSchema,
	RouteDefinition,
} from "@better-rest/core/contract";
import {
	type StandardSchemaV1,
	validateStandardSchema,
} from "@better-rest/core/standard-schema";
import type { MaybePromise } from "@better-rest/core/utils";
import { mapMaybePromise } from "./maybePromise.ts";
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

type SegmentValidationResult = StandardSchemaV1.Result<unknown>;

const noIssues: readonly StandardSchemaV1.Issue[] = [];

const skippedSegment: SegmentValidationResult = { value: undefined };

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

// Without inherited properties, a `__proto__` key is an ordinary key, and fields
// the query doesn't contain read as undefined. V8 is slow to fill the objects
// `Object.create(null)` returns, but not ones that only inherit from one.
const QueryData = function () {} as unknown as new () => Record<
	string,
	unknown
>;
QueryData.prototype = Object.create(null);

// Decodes like `URLSearchParams`, which is slower to create than most names and
// values are to decode.
const decodeQueryText = (text: string): string => {
	const spaced = text.includes("+") ? text.replaceAll("+", " ") : text;
	if (!spaced.includes("%")) return spaced;
	try {
		return decodeURIComponent(spaced);
	} catch {
		// Only `URLSearchParams` decodes malformed escapes.
		return new URLSearchParams(`=${text}`).get("")!;
	}
};

export function parseQuery(
	url: string,
	arrayKeys = noArrayKeys,
): Record<string, unknown> {
	const data = new QueryData();
	const queryStart = url.indexOf("?");
	if (queryStart === -1) return data;

	let start = queryStart + 1;
	const isEncoded = url.includes("%", start) || url.includes("+", start);
	const read = (from: number, to: number) => {
		const text = url.slice(from, to);
		return isEncoded ? decodeQueryText(text) : text;
	};

	// Scanned in place, without an array of pairs.
	while (start < url.length) {
		let end = url.indexOf("&", start);
		if (end === -1) end = url.length;
		if (end > start) {
			const separator = url.indexOf("=", start);
			if (separator === -1 || separator > end) {
				setQueryValue(data, arrayKeys, read(start, end), "");
			} else {
				setQueryValue(
					data,
					arrayKeys,
					read(start, separator),
					read(separator + 1, end),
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

const validateStackedRequestSegment = (
	schemas: readonly StandardSchemaV1[],
	input: unknown,
	index = 0,
	merged: Record<string, unknown> = {},
): MaybePromise<SegmentValidationResult> => {
	if (index === schemas.length) return { value: merged };

	return mapMaybePromise(
		validateStandardSchema(schemas[index]!, input),
		(result) => {
			if (result.issues) return result;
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
	return schemas.length > 1
		? validateStackedRequestSegment(schemas, input)
		: validateStandardSchema(schemas[0]!, input);
};

type RequestSegmentValues = Record<
	"body" | "query" | "params" | "headers",
	unknown
>;

const toValidatedRequest = (
	body: SegmentValidationResult,
	query: SegmentValidationResult,
	params: SegmentValidationResult,
	headers: SegmentValidationResult,
): RequestSegmentValues => {
	if (body.issues || query.issues || params.issues || headers.issues) {
		throw new RequestValidationFailed({
			data: {
				body: body.issues ?? noIssues,
				query: query.issues ?? noIssues,
				params: params.issues ?? noIssues,
				headers: headers.issues ?? noIssues,
			},
		});
	}
	return {
		body: body.value,
		query: query.value,
		params: params.value,
		headers: headers.value,
	};
};

const noRequestSegments: RequestSegmentValues = {
	body: undefined,
	query: undefined,
	params: undefined,
	headers: undefined,
};

// Runs before the body is decoded, since the headers declare its content type.
export function validateRequestHeaders(
	route: RouteDefinition,
	headers: Record<string, string | undefined>,
): MaybePromise<unknown> {
	return mapMaybePromise(
		validateRequestSegment(route.request?.headers, headers),
		(result) => {
			if (!result.issues) return result.value;
			throw new RequestValidationFailed({
				data: {
					body: noIssues,
					query: noIssues,
					params: noIssues,
					headers: result.issues,
				},
			});
		},
	);
}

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
	const body = validateRequestSegment(requestSchemas.body, segments.body);
	const query = validateRequestSegment(requestSchemas.query, segments.query);
	// Params of dynamic path segments without a schema are passed as strings.
	const params = hasSchemas(requestSchemas.params)
		? validateRequestSegment(requestSchemas.params, segments.params)
		: { value: segments.params };
	const headers = headersValidated
		? { value: segments.headers }
		: validateRequestSegment(requestSchemas.headers, segments.headers);
	if (
		body instanceof Promise ||
		query instanceof Promise ||
		params instanceof Promise ||
		headers instanceof Promise
	) {
		return Promise.all([body, query, params, headers]).then((results) =>
			toValidatedRequest(...results),
		);
	}
	return toValidatedRequest(body, query, params, headers);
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

// A response without a headers schema declares no contract for its headers, so
// it sends the ones it was given.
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
