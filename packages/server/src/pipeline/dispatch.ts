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
} from "./handleHttpRoute.ts";
import { BadRequest, UnsupportedMediaType } from "./errors.ts";
import { acceptsRequestMediaType } from "./requestContentType.ts";
import type { SerializedHttpResponse } from "./serializeHttpRouteResult.ts";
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

// Runs inside the handler, so writing adds no promise.
export type ResponseWriter<TTarget, TOut> = (
	result: RouteResult | Response,
	target: TTarget,
) => MaybePromise<TOut>;

// Handles a request matched to its route, and throws or rejects with any error,
// for interceptors and the app to send. Responds synchronously when all the
// route's steps are synchronous, which avoids microtask hops, so each step
// that may be asynchronous checks for a promise instead of awaiting.
export type RequestHandler<TRequest, TTarget, TOut> = (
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

// `declared` is the content type the validated headers accept.
const readBody = async <TRequest>(
	reader: RequestReader<TRequest>,
	request: TRequest,
	declared: string | undefined,
	parsedBody: unknown,
): Promise<unknown> => {
	const contentType = reader.contentType(request);
	const mediaType = normalizeMediaType(contentType);
	if (!acceptsRequestMediaType(declared, mediaType)) {
		throw new UnsupportedMediaType();
	}
	// Reading `request.body` would create a stream and slow down decoding, so
	// the content type tells whether there is a body.
	if (parsedBody !== undefined || !mediaType) return parsedBody;
	const body = reader.body(request, contentType);
	try {
		return await decodeBody(body, mediaType);
	} catch (error) {
		// An interceptor can pass on a body that throws a `RouteError`, such as
		// `413` for one over its size limit. Any other error means a malformed
		// body.
		throw error instanceof RouteError
			? error
			: new BadRequest({ message: "Invalid request body." });
	}
};

const createRequestHandler = <TRequest extends object, TTarget, TOut>(
	implementation: RuntimeImplementation,
	pathParams: PathParams,
	options: CreateRouteHandlersOptions,
	reader: RequestReader<TRequest>,
	write: ResponseWriter<TTarget, TOut>,
): RequestHandler<TRequest, TTarget, TOut> => {
	const { route, queryArrayKeys } = implementation;
	const hasBody = route.request?.body !== undefined;
	const hasQuery = Boolean(route.request?.query?.length);
	const hasHeaders = Boolean(route.request?.headers?.length);
	const validatesHeaders = hasHeaders && !options.disableRequestValidation;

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
				route,
				routeRequest.headers!,
			);
		}
		routeRequest.body = await readBody(
			reader,
			request,
			options.disableRequestValidation
				? normalizeMediaType(reader.contentType(request)) || undefined
				: routeRequest.headers?.["content-type"],
			parsedBody,
		);
		return write(
			await executeRoute(
				implementation,
				routeRequest,
				options,
				validatesHeaders,
			),
			target,
		);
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
		const result = executeRoute(implementation, routeRequest, options);
		return result instanceof Promise
			? result.then((value) => write(value, target))
			: write(result, target);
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
			),
			staticResponse: implementation.isStatic
				? prepareStaticResponse(implementation, options)
				: undefined,
		};
	});
