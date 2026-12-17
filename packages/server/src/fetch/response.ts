import {
	encodeBody,
	isAsyncIterable,
	isJsonBody,
} from "@better-rest/core/body";
import type { MaybePromise } from "@better-rest/core/utils";
import type { HttpRouteResult } from "../pipeline/handleHttpRoute.ts";
import { cancelBody } from "../pipeline/headResponse.ts";
import { mapMaybePromise } from "../pipeline/maybePromise.ts";
import {
	serializeHttpResponseParts,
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

// Setting headers on a `Response` costs less than creating it with them, on Bun
// and Node. Bun is also faster without options.
const createResponse = (
	body: ConstructorParameters<typeof Response>[0],
	status: number,
) => (status === 200 ? new Response(body) : new Response(body, { status }));

export const toFetchResponse = ({
	status,
	headers: values,
	body,
}: SerializedHttpResponse): Response => {
	const response = createResponse(toBodyInit(body), status);
	for (const name in values) {
		const value = values[name]!;
		if (typeof value === "string") response.headers.set(name, value);
		else for (const item of value) response.headers.append(name, item);
	}
	return response;
};

const isEmpty = (headers: HttpRouteResult["headers"]) => {
	for (const _ in headers) return false;
	return true;
};

const isOnlyContentType = (headers: HttpRouteResult["headers"]) => {
	for (const name in headers) if (name !== "content-type") return false;
	return true;
};

// Faster than `JSON.stringify` on Bun, but slower on Node.
const hasFastResponseJson = "Bun" in globalThis;

const createBodyResponse = (
	{ value, contentType }: { value: unknown; contentType: string },
	{ status, headers, cookies }: HttpRouteResult,
): Response => {
	// The runtime adds `text/plain` to a string itself, which is faster on Bun.
	// Bun adds it when it sends the response, so `headers` doesn't have it, and
	// doesn't add it to an empty string.
	if (
		typeof value === "string" &&
		value !== "" &&
		contentType === "text/plain" &&
		!cookies?.length &&
		isOnlyContentType(headers)
	) {
		return createResponse(value, status);
	}
	if (
		hasFastResponseJson &&
		// Without headers, the type is `application/json` only for values sent
		// as JSON, except a JSON file.
		(isEmpty(headers) && contentType === "application/json"
			? !(value instanceof Blob)
			: isJsonBody(value, contentType))
	) {
		const response =
			status === 200 ? Response.json(value) : Response.json(value, { status });
		if (contentType !== "application/json") {
			response.headers.set("content-type", contentType);
		}
		return response;
	}
	const response = createResponse(
		toBodyInit(encodeBody(value, contentType)),
		status,
	);
	// The runtime sets the type of `FormData`, with the boundary it generates.
	if (!(value instanceof FormData)) {
		response.headers.set("content-type", contentType);
	}
	return response;
};

export const serializeFetchResult = (
	result: HttpRouteResult | Response,
): Response => {
	if (result instanceof Response) return result;
	const { status, headers, cookies, body } = result;
	if (body && "events" in body) {
		return toFetchResponse(serializeHttpResponseParts(result));
	}
	const response = body
		? createBodyResponse(body, result)
		: createResponse(null, status);
	for (const name in headers) {
		const value = headers[name];
		// The body's content type is already set.
		if (value === undefined || (body && name === "content-type")) continue;
		response.headers.set(name, String(value));
	}
	cookies?.forEach((cookie, index) => {
		// The first replaces a `set-cookie` in `headers`.
		if (index === 0) response.headers.set("set-cookie", cookie);
		else response.headers.append("set-cookie", cookie);
	});
	return response;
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
