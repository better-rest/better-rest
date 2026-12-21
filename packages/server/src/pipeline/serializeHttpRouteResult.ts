import {
	encodeBody,
	normalizeMediaType,
	type BodyValue,
} from "@better-rest/core/body";
import type { RouteResult } from "./handleHttpRoute.ts";
import type { RouteError } from "@better-rest/core";
import { asRouteError } from "./asRouteError.ts";
import { InternalServerError } from "./errors.ts";
import { frameSseStream } from "./sse.ts";

const SSE = "text/event-stream";

// `set-cookie` holds every cookie.
export type ResponseHeaders = Record<string, string | string[]>;

const setHeaders = (
	headers: ResponseHeaders,
	values: Record<string, unknown> | undefined,
	cookies: readonly string[] | undefined,
) => {
	for (const name in values) {
		const value = values[name];
		if (value !== undefined) headers[name.toLowerCase()] = String(value);
	}
	if (cookies?.length) headers["set-cookie"] = [...cookies];
};

export type SerializedHttpResponse = {
	status: number;
	headers: ResponseHeaders;
	body: BodyValue | null;
};

export function serializeHttpResponseParts({
	status,
	headers: values,
	cookies,
	body,
}: RouteResult): SerializedHttpResponse {
	const headers: ResponseHeaders = {};
	setHeaders(headers, values, cookies);
	if (!body) return { status, headers, body: null };

	// `cache-control: no-cache` keeps proxies from caching or buffering the
	// stream, unless the handler sets its own.
	if ("stream" in body) {
		// A declared content type keeps its parameters, such as `charset`.
		if (normalizeMediaType(headers["content-type"] as string) !== SSE) {
			headers["content-type"] = SSE;
		}
		headers["cache-control"] ??= "no-cache";
		return { status, headers, body: frameSseStream(body.stream, body.sse) };
	}

	const { value, contentType } = body;
	// The runtime sets the type of `FormData`, with the boundary it generates.
	if (value instanceof FormData) delete headers["content-type"];
	else headers["content-type"] = contentType;
	return { status, headers, body: encodeBody(value, contentType) };
}

const serializeRouteError = ({
	status,
	headers: values,
	cookies,
	code,
	message,
	data,
}: RouteError): SerializedHttpResponse => {
	const headers: ResponseHeaders = {};
	setHeaders(headers, values as Record<string, unknown>, cookies);
	headers["content-type"] = "application/json";
	// JSON leaves out `data` when it's undefined.
	return { status, headers, body: JSON.stringify({ code, message, data }) };
};

export const serializeError = (error: unknown): SerializedHttpResponse => {
	try {
		return serializeRouteError(asRouteError(error));
	} catch (cause) {
		// An error JSON can't encode, such as with a bigint in its data, is a
		// server bug.
		return serializeRouteError(new InternalServerError({ cause }));
	}
};
