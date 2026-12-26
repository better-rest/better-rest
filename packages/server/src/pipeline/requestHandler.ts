import {
	decodeBody,
	normalizeMediaType,
	type IncomingBody,
} from "@better-rest/core/body";
import type { MaybePromise } from "@better-rest/core/utils";
import type { HttpRequest } from "../builder/httpRequest.ts";
import type { RuntimeImplementation } from "../routing/match.ts";
import { BadRequest, UnsupportedMediaType } from "./errors.ts";
import type { PipelineOptions } from "./executeRoute.ts";
import {
	parseQuery,
	validateRequestSegments,
	type RequestSegments,
} from "./validation.ts";

// Reads a runtime's own request.
export type RequestReader<TRequest> = {
	method: (request: TRequest) => string;
	// The path and query, with or without an origin.
	url: (request: TRequest) => string;
	contentType: (request: TRequest) => string;
	// Returns a new object, which the reader's caller changes.
	headers: (request: TRequest) => Record<string, string>;
	// The body that a framework already read and parsed, if any.
	parsedBody?: (request: TRequest) => unknown;
	// Throws when the body was already read.
	body: (request: TRequest, contentType: string) => IncomingBody;
	toHttpRequest: (request: TRequest) => HttpRequest;
};

// The error for a body read before the route, which would otherwise look
// malformed.
export const bodyAlreadyRead = () =>
	new Error("The request body was already read, such as by a body parser.");

export type InputReader<TRequest> = (
	request: TRequest,
	params: Record<string, string> | undefined,
) => MaybePromise<RequestSegments>;

// Reads and validates only what the route defines.
export const createInputReader = <TRequest>(
	{ route, queryArrayKeys, requestSchemas }: RuntimeImplementation,
	{ disableRequestValidation }: PipelineOptions,
	reader: RequestReader<TRequest>,
): InputReader<TRequest> => {
	const schemas = disableRequestValidation ? undefined : requestSchemas;
	const hasBody = route.request?.body !== undefined;
	const hasQuery = Boolean(route.request?.query?.length);
	const hasHeaders = Boolean(route.request?.headers?.length);

	// Request headers schemas see the normalized media type.
	const readHeaders = (request: TRequest) => {
		const headers = reader.headers(request);
		const contentType = headers["content-type"];
		if (contentType !== undefined) {
			headers["content-type"] = normalizeMediaType(contentType);
		}
		return headers;
	};

	const readWithBody = async (request: TRequest, input: RequestSegments) => {
		// The validated headers state the content types the route accepts, so they
		// are validated before the body is decoded.
		if (schemas?.headers) {
			await validateRequestSegments({ headers: schemas.headers }, input);
		}
		const contentType = reader.contentType(request);
		const mediaType = normalizeMediaType(contentType);
		const declared = disableRequestValidation
			? mediaType || undefined
			: input.headers?.["content-type"];
		// The headers schema already checked a declared content type. Multipart needs
		// no declaration, since Fetch generates the boundary for `FormData` and a
		// call can't state it. A request without a content type has no body, which
		// the body schema then validates.
		if (
			mediaType &&
			typeof declared !== "string" &&
			mediaType !== "application/json" &&
			mediaType !== "multipart/form-data"
		) {
			throw new UnsupportedMediaType();
		}
		input.body = reader.parsedBody?.(request);
		// Reading a Fetch body's stream would slow down decoding, so the content
		// type tells whether there is a body.
		if (input.body === undefined && mediaType) {
			const body = reader.body(request, contentType);
			// Decoded here, since a function of its own would add a promise.
			try {
				input.body = await decodeBody(body, mediaType);
			} catch {
				throw new BadRequest({ message: "Invalid request body." });
			}
		}
		return schemas
			? validateRequestSegments({ ...schemas, headers: undefined }, input)
			: input;
	};

	return (request, params) => {
		const input: RequestSegments = {
			params,
			query: hasQuery
				? parseQuery(reader.url(request), queryArrayKeys)
				: undefined,
			headers: hasHeaders ? readHeaders(request) : undefined,
			body: undefined,
		};
		if (hasBody) return readWithBody(request, input);
		return schemas ? validateRequestSegments(schemas, input) : input;
	};
};
