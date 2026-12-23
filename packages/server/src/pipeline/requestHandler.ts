import { RouteError, type InterceptedRoute } from "@better-rest/core";
import {
	decodeBody,
	normalizeMediaType,
	type IncomingBody,
} from "@better-rest/core/body";
import type { AbsolutePath, HttpMethod } from "@better-rest/core/contract";
import type { MaybePromise } from "@better-rest/core/utils";
import {
	assertPathParams,
	flattenRouteImplementations,
	parsePathParams,
	readAttachedPathParams,
	readPathParams,
	resolveImplementationPath,
	type PathParams,
	type RuntimeImplementation,
	type RuntimeImplementationTree,
} from "../routing/match.ts";
import { readRequestPathname } from "../routing/requestUrl.ts";
import type {
	CreateRouteHandlersOptions,
	HandleOptions,
} from "./handleOptions.ts";
import {
	executeRoute,
	type RouteRequest,
	type RouteResult,
} from "./executeRoute.ts";
import { BadRequest, UnsupportedMediaType } from "./errors.ts";
import { acceptsRequestMediaType } from "./requestContentType.ts";
import type { SerializedHttpResponse } from "./serializeResponse.ts";
import { prepareStaticResponse } from "./staticResponse.ts";
import { parseQuery, validateRequestHeaders } from "./validation.ts";

// Request headers schemas see the normalized media type.
const readHeaders = <TRequest>(
	reader: RequestReader<TRequest>,
	request: TRequest,
): Record<string, string | undefined> => {
	const headers = reader.headers(request);
	const contentType = headers["content-type"];
	if (contentType !== undefined) {
		headers["content-type"] = normalizeMediaType(contentType);
	}
	return headers;
};

export type RequestReader<TRequest> = {
	url: (request: TRequest) => string;
	contentType: (request: TRequest) => string;
	// Returns a new object, which the handler changes.
	headers: (request: TRequest) => Record<string, string>;
	// Throws when the body was already read, such as by a body parser.
	body: (request: TRequest, contentType: string) => IncomingBody;
};

export type ResponseWriter<TTarget, TOut> = (
	result: RouteResult | Response,
	target: TTarget,
) => MaybePromise<TOut>;

export type ErrorWriter<TTarget, TOut> = (
	error: RouteError,
	target: TTarget,
) => MaybePromise<TOut>;

const catchRouteError = (error: unknown): MaybePromise<RouteError> =>
	error instanceof RouteError ? error : Promise.reject(error);

// Handles a request matched to its route, and throws or rejects with any error,
// for interceptors and the app to send. Responds synchronously when all the
// route's steps are synchronous, which avoids microtask hops, so each step
// that may be asynchronous checks for a promise instead of awaiting.
type RequestHandler<TRequest, TTarget, TOut> = (
	request: TRequest,
	target: TTarget,
	options: HandleOptions<object> | undefined,
) => MaybePromise<TOut>;

// The error for a body read before the route, which would otherwise look
// malformed.
export const bodyAlreadyRead = () =>
	new Error(
		"The request body was already read. Pass the parsed body as the `body` option.",
	);

// The URL is only read when the route needs it, and params a router attached to
// the request are used as they are.
const readParams = <TRequest extends object>(
	pathParams: PathParams,
	reader: RequestReader<TRequest>,
	request: TRequest,
	params: Record<string, string> | undefined,
): Record<string, string> | undefined => {
	if (pathParams.params.length === 0) return undefined;
	if (params) return assertPathParams(pathParams, params);
	return (
		readAttachedPathParams(pathParams, request) ??
		readPathParams(pathParams, readRequestPathname(reader.url(request)))
	);
};

const createRequestHandler = <TRequest extends object, TTarget, TOut>(
	implementation: RuntimeImplementation,
	pathParams: PathParams,
	options: CreateRouteHandlersOptions,
	reader: RequestReader<TRequest>,
	write: ResponseWriter<TTarget, TOut>,
	writeError: ErrorWriter<TTarget, TOut> | undefined,
): RequestHandler<TRequest, TTarget, TOut> => {
	const { route, queryArrayKeys, requestSchemas } = implementation;
	const hasBody = route.request?.body !== undefined;
	const hasQuery = Boolean(route.request?.query?.length);
	const hasHeaders = Boolean(route.request?.headers?.length);
	const validatesHeaders =
		requestSchemas?.headers !== undefined && !options.disableRequestValidation;

	// A rejection that travels to the app is slow, so without interceptors to
	// receive the error, it's sent from here.
	const catchError = writeError && catchRouteError;
	const send = (
		result: RouteResult | Response | RouteError,
		target: TTarget,
	): MaybePromise<TOut> =>
		result instanceof RouteError
			? writeError!(result, target)
			: write(result, target);

	const handleWithBody = async (
		request: TRequest,
		target: TTarget,
		routeRequest: RouteRequest,
		parsedBody: unknown,
	): Promise<TOut> => {
		// The validated headers state the content types the route accepts, so they
		// are validated before the body is decoded.
		if (validatesHeaders) {
			routeRequest.headers = await validateRequestHeaders(
				requestSchemas.headers,
				routeRequest.headers!,
			);
		}
		const contentType = reader.contentType(request);
		const mediaType = normalizeMediaType(contentType);
		const declared = options.disableRequestValidation
			? mediaType || undefined
			: routeRequest.headers?.["content-type"];
		if (!acceptsRequestMediaType(declared, mediaType)) {
			throw new UnsupportedMediaType();
		}
		routeRequest.body = parsedBody;
		// Reading `request.body` would create a stream and slow down decoding, so
		// the content type tells whether there is a body.
		if (parsedBody === undefined && mediaType) {
			const body = reader.body(request, contentType);
			try {
				routeRequest.body = await decodeBody(body, mediaType);
			} catch (error) {
				// An interceptor can pass on a body that throws a `RouteError`, such as
				// `413` for one over its size limit. Any other error means a malformed
				// body.
				throw error instanceof RouteError
					? error
					: new BadRequest({ message: "Invalid request body." });
			}
		}
		const result = executeRoute(
			implementation,
			routeRequest,
			options,
			validatesHeaders,
			catchError,
		);
		return send(result instanceof Promise ? await result : result, target);
	};

	return (request, target, handleOptions) => {
		const routeRequest: RouteRequest = {
			params: readParams(pathParams, reader, request, handleOptions?.params),
			query: hasQuery
				? parseQuery(reader.url(request), queryArrayKeys)
				: undefined,
			headers: hasHeaders ? readHeaders(reader, request) : undefined,
			body: undefined,
			context: handleOptions?.context,
		};
		if (hasBody) {
			return handleWithBody(request, target, routeRequest, handleOptions?.body);
		}
		const result = executeRoute(
			implementation,
			routeRequest,
			options,
			false,
			catchError,
		);
		return result instanceof Promise
			? result.then((value) => send(value, target))
			: send(result, target);
	};
};

export type CompiledRoute<TRequest, TTarget, TOut> = {
	method: HttpMethod;
	path: string;
	definition: InterceptedRoute;
	handle: RequestHandler<TRequest, TTarget, TOut>;
	staticResponse: SerializedHttpResponse | Response | undefined;
};

export const compileRouteTree = <TRequest extends object, TTarget, TOut>(
	implementations: RuntimeImplementationTree,
	options: CreateRouteHandlersOptions,
	reader: RequestReader<TRequest>,
	write: ResponseWriter<TTarget, TOut>,
	// Left out when interceptors receive the errors.
	writeError: ErrorWriter<TTarget, TOut> | undefined,
): CompiledRoute<TRequest, TTarget, TOut>[] =>
	flattenRouteImplementations(implementations).map((implementation) => {
		const path = resolveImplementationPath(implementation.route.path);
		return {
			method: implementation.route.method,
			path,
			definition: { ...implementation.route, path: path as AbsolutePath },
			handle: createRequestHandler(
				implementation,
				parsePathParams(path),
				options,
				reader,
				write,
				writeError,
			),
			staticResponse: implementation.isStatic
				? prepareStaticResponse(implementation, options)
				: undefined,
		};
	});
