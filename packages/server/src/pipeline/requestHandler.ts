import {
	decodeBody,
	formTypes,
	normalizeMediaType,
	type IncomingBody,
} from "@better-rest/core/body";
import type { MaybePromise } from "@better-rest/core/utils";
import type { HttpRequestHead } from "../builder/httpRequest.ts";
import type { RuntimeImplementation } from "../routing/match.ts";
import { BadRequest, UnsupportedMediaType } from "./errors.ts";
import type { PipelineOptions } from "./executeRoute.ts";
import type { ServedRequest } from "./servedRequest.ts";
import {
	parseQuery,
	readFormFields,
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
	// The bytes of the body, or `null` without one.
	bodyChunks: (request: TRequest) => AsyncIterable<Uint8Array> | null;
	bodyUsed: (request: TRequest) => boolean;
	toHttpRequest: (request: TRequest) => HttpRequestHead;
};

// The error for a body read before the route, which would otherwise look
// malformed.
export const bodyAlreadyRead = () =>
	new Error(
		"The request body was already read, such as by the route or a body parser.",
	);

export type InputReader<TRequest> = (
	request: TRequest,
	params: Record<string, string> | undefined,
	served: ServedRequest<TRequest>,
) => MaybePromise<RequestSegments>;

// Reads and validates only what the route defines.
export const createInputReader = <TRequest>(
	{
		route,
		queryArrayKeys,
		formArrayKeys,
		requestSchemas,
	}: RuntimeImplementation,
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

	const readWithBody = async (
		request: TRequest,
		input: RequestSegments,
		served: ServedRequest<TRequest>,
	) => {
		// The validated headers state the content types the route accepts, so they
		// are validated before the body is decoded.
		if (schemas?.headers) {
			await validateRequestSegments({ headers: schemas.headers }, input);
		}
		const contentType = reader.contentType(request);
		const mediaType = normalizeMediaType(contentType);
		// The headers schema already checked a declared content type. A request
		// without a content type has no body, which the body schema then validates.
		const isAccepted =
			!mediaType ||
			disableRequestValidation ||
			(formArrayKeys
				? formTypes.includes(mediaType)
				: mediaType === "application/json" ||
					typeof input.headers?.["content-type"] === "string");
		if (!isAccepted) throw new UnsupportedMediaType();
		if (!served.isKept) input.body = reader.parsedBody?.(request);
		// Reading a Fetch body's stream would slow down decoding, so the content
		// type tells whether there is a body.
		if (input.body === undefined && mediaType) {
			const body = served.isKept ? served : reader.body(request, contentType);
			// Decoded here, since a function of its own would add a promise.
			try {
				input.body = await decodeBody(body, mediaType);
			} catch {
				throw new BadRequest({ message: "Invalid request body." });
			}
		}
		if (formArrayKeys) input.body = readFormFields(input.body, formArrayKeys);
		return schemas
			? validateRequestSegments({ ...schemas, headers: undefined }, input)
			: input;
	};

	return (request, params, served) => {
		const input: RequestSegments = {
			params,
			query: hasQuery
				? parseQuery(reader.url(request), queryArrayKeys)
				: undefined,
			headers: hasHeaders ? readHeaders(request) : undefined,
			body: undefined,
		};
		if (hasBody) return readWithBody(request, input, served);
		return schemas ? validateRequestSegments(schemas, input) : input;
	};
};
