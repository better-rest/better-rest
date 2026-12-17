import { isAsyncIterable } from "@better-rest/core/body";
import type { MaybePromise } from "@better-rest/core/utils";
import type { HttpRouteResult } from "../pipeline/handleHttpRoute.ts";
import { cancelBody } from "../pipeline/headResponse.ts";
import { mapMaybePromise } from "../pipeline/maybePromise.ts";
import {
	serializeHttpResponseParts,
	type ResponseHeaders,
	type SerializedHttpResponse,
} from "../pipeline/serializeHttpRouteResult.ts";

const encodeChunks = async function* (
	body: AsyncIterable<unknown>,
): AsyncIterableIterator<unknown> {
	const encoder = new TextEncoder();
	for await (const chunk of body) {
		yield typeof chunk === "string" ? encoder.encode(chunk) : chunk;
	}
};

// Views may be of a `SharedArrayBuffer`, which `BodyInit` omits.
const toBodyInit = (value: unknown) =>
	(isAsyncIterable(value) && !(value instanceof ReadableStream)
		? ReadableStream.from(encodeChunks(value))
		: value) as ConstructorParameters<typeof Response>[0];

const toFetchHeaders = (values: ResponseHeaders) => {
	const headers = new Headers();
	for (const name in values) {
		const value = values[name]!;
		if (typeof value === "string") headers.set(name, value);
		else for (const item of value) headers.append(name, item);
	}
	return headers;
};

export const toFetchResponse = ({
	status,
	headers,
	body,
}: SerializedHttpResponse): Response =>
	new Response(body === null ? null : toBodyInit(body), {
		status,
		headers: toFetchHeaders(headers),
	});

const isEmpty = (headers: HttpRouteResult["headers"]) => {
	for (const _ in headers) return false;
	return true;
};

const isOnlyContentType = (headers: HttpRouteResult["headers"]) => {
	for (const name in headers) if (name !== "content-type") return false;
	return true;
};

export const serializeFetchResult = (
	result: HttpRouteResult | Response,
): Response => {
	if (result instanceof Response) return result;
	// `Response.json` serializes faster than `JSON.stringify`, but only without
	// headers to set.
	if (
		result.body &&
		"value" in result.body &&
		isEmpty(result.headers) &&
		!result.cookies?.length &&
		result.body.contentType === "application/json" &&
		// A JSON file is sent as it is.
		!(result.body.value instanceof Blob)
	) {
		// Bun serializes faster without options.
		return result.status === 200
			? Response.json(result.body.value)
			: Response.json(result.body.value, { status: result.status });
	}
	// The runtime adds `text/plain` to a string itself, which is faster on Bun.
	// Bun adds it when it sends the response, so `headers` doesn't have it, and
	// doesn't add it to an empty string.
	if (
		result.body &&
		"value" in result.body &&
		typeof result.body.value === "string" &&
		result.body.value !== "" &&
		result.body.contentType === "text/plain" &&
		!result.cookies?.length &&
		isOnlyContentType(result.headers)
	) {
		return result.status === 200
			? new Response(result.body.value)
			: new Response(result.body.value, { status: result.status });
	}
	return toFetchResponse(serializeHttpResponseParts(result));
};

const withoutBody = (response: Response): Response => {
	void cancelBody(response.body);
	return new Response(null, response);
};

// A `HEAD` request runs the `GET` route. Its body is dropped only where a
// response leaves better-rest, so interceptors see the same responses for both
// methods.
export const respondTo = <TResponse extends MaybePromise<Response>>(
	request: Request,
	response: TResponse,
): TResponse =>
	(request.method === "HEAD"
		? mapMaybePromise(response, withoutBody)
		: response) as TResponse;
