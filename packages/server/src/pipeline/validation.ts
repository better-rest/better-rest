import {
	isObject,
	type StandardSchemaV1,
	validateStandardSchema,
} from "@better-rest/core/standard-schema";
import { isThenable, type MaybePromise } from "@better-rest/core/utils";
import type { RouteRequestDefinition } from "@better-rest/core/contract";
import type { ResponseSchemas } from "../routing/match.ts";
import { setKey } from "../routing/setKey.ts";
import { isSseServerEvent } from "./sse.ts";
import {
	BadRequest,
	RequestValidationIssues,
	responseValidationFailed,
} from "./errors.ts";

export type RequestSegments = {
	body?: unknown;
	query?: Record<string, unknown>;
	params?: unknown;
	headers?: Record<string, string | undefined>;
};

type SegmentValidationResult = StandardSchemaV1.Result<unknown>;

const noIssues: readonly StandardSchemaV1.Issue[] = [];

const noArrayKeys: ReadonlySet<string> = new Set();

const setValue = (
	data: Record<string, unknown>,
	arrayKeys: ReadonlySet<string>,
	key: string,
	value: unknown,
) => {
	if (!arrayKeys.has(key)) {
		setKey(data, key, value);
		return;
	}
	const current = data[key];
	if (Array.isArray(current)) current.push(value);
	else setKey(data, key, [value]);
};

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
	const data: Record<string, unknown> = {};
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
				setValue(data, arrayKeys, read(start, end), "");
			} else {
				setValue(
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

export const readFormFields = (
	body: unknown,
	arrayKeys: ReadonlySet<string>,
): unknown => {
	if (body instanceof FormData || body instanceof URLSearchParams) {
		const data: Record<string, unknown> = {};
		for (const [key, value] of body) setValue(data, arrayKeys, key, value);
		return data;
	}
	if (!isObject(body)) return body;
	// Body parsers can't tell that a field sent once is an array.
	const data = { ...body };
	for (const key of arrayKeys) {
		const value = data[key];
		if (value !== undefined && !Array.isArray(value)) data[key] = [value];
	}
	return data;
};

const validateStackedRequestSegment = (
	schemas: readonly StandardSchemaV1[],
	input: unknown,
	index = 0,
	merged: Record<string, unknown> = {},
): MaybePromise<SegmentValidationResult> => {
	if (index === schemas.length) return { value: merged };

	const validateRest = (result: SegmentValidationResult) => {
		if (result.issues) return result;
		if (typeof result.value !== "object" || result.value === null) {
			throw new TypeError("Stacked request schema outputs must be objects.");
		}
		return validateStackedRequestSegment(schemas, input, index + 1, {
			...merged,
			...result.value,
		});
	};
	const result = validateStandardSchema(schemas[index]!, input);
	return isThenable(result) ? result.then(validateRest) : validateRest(result);
};

const validateRequestSegment = (
	schemas: RouteRequestDefinition[keyof RouteRequestDefinition],
	input: unknown,
): MaybePromise<SegmentValidationResult> | undefined => {
	if (!schemas) return undefined;
	return schemas.length > 1
		? validateStackedRequestSegment(schemas, input)
		: validateStandardSchema(schemas[0]!, input);
};

// A segment without a result keeps its value.
const applyValidated = (
	segments: RequestSegments,
	body: SegmentValidationResult | undefined,
	query: SegmentValidationResult | undefined,
	params: SegmentValidationResult | undefined,
	headers: SegmentValidationResult | undefined,
): RequestSegments => {
	if (body?.issues || query?.issues || params?.issues || headers?.issues) {
		throw new BadRequest({
			message: "Request validation failed.",
			cause: new RequestValidationIssues({
				body: body?.issues ?? noIssues,
				query: query?.issues ?? noIssues,
				params: params?.issues ?? noIssues,
				headers: headers?.issues ?? noIssues,
			}),
		});
	}
	if (body) segments.body = body.value;
	if (query) segments.query = query.value as RequestSegments["query"];
	if (params) segments.params = params.value;
	if (headers) segments.headers = headers.value as RequestSegments["headers"];
	return segments;
};

// Replaces the segments with their validated values, in the object it's given.
export function validateRequestSegments(
	schemas: RouteRequestDefinition,
	segments: RequestSegments,
): MaybePromise<RequestSegments> {
	const body = validateRequestSegment(schemas.body, segments.body);
	const query = validateRequestSegment(schemas.query, segments.query);
	const params = validateRequestSegment(schemas.params, segments.params);
	const headers = validateRequestSegment(schemas.headers, segments.headers);
	if (
		isThenable(body) ||
		isThenable(query) ||
		isThenable(params) ||
		isThenable(headers)
	) {
		return Promise.all([body, query, params, headers]).then((results) =>
			applyValidated(segments, ...results),
		);
	}
	return applyValidated(segments, body, query, params, headers);
}

export type ResponseParts = {
	headers: Record<string, unknown> | undefined;
	body: unknown;
};

const toValidResponse = (
	response: ResponseParts,
	headers: SegmentValidationResult | undefined,
	body: SegmentValidationResult | undefined,
): ResponseParts => {
	if (headers?.issues || body?.issues) {
		throw responseValidationFailed(body?.issues, headers?.issues);
	}
	return {
		headers: headers
			? (headers.value as ResponseParts["headers"])
			: response.headers,
		body: body ? body.value : response.body,
	};
};

// The headers and body are validated together, so a failure reports both. A
// response without a headers schema declares no contract for its headers, so
// it sends the ones it was given.
export const validateResponse = (
	schemas: ResponseSchemas,
	headers: ResponseParts["headers"],
	body: unknown,
): MaybePromise<ResponseParts> => {
	const headersResult = schemas.headers
		? validateStandardSchema(schemas.headers, headers ?? {})
		: undefined;
	const bodyResult = schemas.body
		? validateStandardSchema(schemas.body, body)
		: undefined;
	if (isThenable(headersResult) || isThenable(bodyResult)) {
		return Promise.all([headersResult, bodyResult]).then((results) =>
			toValidResponse({ headers, body }, ...results),
		);
	}
	return toValidResponse({ headers, body }, headersResult, bodyResult);
};

const validateStreamChunk = async (
	schema: StandardSchemaV1,
	chunk: unknown,
) => {
	const result = await validateStandardSchema(schema, chunk);
	if (result.issues) throw responseValidationFailed(result.issues);
	return result.value;
};

export async function* validateResponseStreamChunks(
	body: AsyncIterable<unknown>,
	schema: StandardSchemaV1,
) {
	for await (const chunk of body) {
		if (isSseServerEvent(chunk)) {
			yield {
				...chunk,
				data: await validateStreamChunk(schema, chunk.data),
			};
		} else {
			yield await validateStreamChunk(schema, chunk);
		}
	}
}
