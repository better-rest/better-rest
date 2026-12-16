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
import {
	readRequestPathname,
	readRequestSearch,
} from "../routing/requestUrl.ts";
import type {
	CreateRouteHandlersOptions,
	HandleOptions,
} from "./handleOptions.ts";
import { mapMaybePromise } from "./maybePromise.ts";
import {
	executeRoute,
	toHttpRouteResult,
	type HttpRouteResult,
} from "./handleHttpRoute.ts";
import { MalformedRequestBody, UnsupportedMediaType } from "./errors.ts";
import { acceptsRequestMediaType } from "./requestContentType.ts";
import type { SerializedHttpResponse } from "./serializeHttpRouteResult.ts";
import { prepareStaticResponse } from "./staticResponse.ts";
import { parseQuery, validateRequestHeaders } from "./validation.ts";

// Request headers schemas see the normalized media type. The headers are copied, since Node's are the request's own.
const withNormalizedContentType = (
	headers: Record<string, string | undefined>,
): Record<string, string | undefined> => {
	const contentType = headers["content-type"];
	return contentType === undefined
		? headers
		: { ...headers, "content-type": normalizeMediaType(contentType) };
};

export type RequestReader<TRequest> = {
	url: (request: TRequest) => string;
	contentType: (request: TRequest) => string;
	headers: (request: TRequest) => Record<string, string>;
	// Throws when the body was already read, such as by a body parser.
	body: (request: TRequest, contentType: string) => IncomingBody;
};

// Runs inside the dispatch, so a request creates one promise.
export type ResponseWriter<TTarget, TOut> = {
	result: (
		result: HttpRouteResult | Response,
		target: TTarget,
	) => MaybePromise<TOut>;
};

// Never throws: route errors reject, for interceptors and the app to send.
// Responds synchronously when all the route's steps are synchronous.
export type Dispatch<TRequest, TTarget, TOut> = (
	implementation: RuntimeImplementation,
	pathParams: PathParams,
	request: TRequest,
	target: TTarget,
	signal: AbortSignal,
	options: HandleOptions<object> | undefined,
) => MaybePromise<TOut>;

// The error for a body read before the route, which would otherwise look
// malformed.
export const bodyAlreadyRead = () =>
	new Error(
		"The request body was already read. Pass the parsed body as the `body` option.",
	);

// An interceptor can pass on a body that throws a `RouteError`, such as `413`
// for one over its size limit. Any other error means a malformed body.
const rejectBody = (error: unknown): never => {
	throw error instanceof RouteError ? error : new MalformedRequestBody();
};

const createDispatch = <TRequest extends object, TTarget, TOut>(
	options: CreateRouteHandlersOptions,
	reader: RequestReader<TRequest>,
	writer: ResponseWriter<TTarget, TOut>,
): Dispatch<TRequest, TTarget, TOut> => {
	const { disableRequestValidation, disableResponseValidation, sse } = options;

	// The validated headers state the content types the route accepts, so they
	// are validated before the body is decoded.
	const readBody = (
		implementation: RuntimeImplementation,
		request: TRequest,
		received: Record<string, string | undefined> | undefined,
		handleOptions: HandleOptions<object> | undefined,
		execute: (
			body: unknown,
			headers: Record<string, string | undefined> | undefined,
			headersValidated: boolean,
		) => MaybePromise<TOut>,
	): MaybePromise<TOut> => {
		const headersValidated =
			!disableRequestValidation && received !== undefined;
		const validated = headersValidated
			? validateRequestHeaders(implementation.route, received!)
			: received;
		return mapMaybePromise(validated, (value) => {
			const headers = value as Record<string, string | undefined> | undefined;
			const contentType = reader.contentType(request);
			const receivedMediaType = normalizeMediaType(contentType);
			const declared = disableRequestValidation
				? receivedMediaType || undefined
				: headers?.["content-type"];
			if (!acceptsRequestMediaType(declared, receivedMediaType)) {
				throw new UnsupportedMediaType();
			}
			if (handleOptions?.body !== undefined) {
				return execute(handleOptions.body, headers, headersValidated);
			}
			// Reading `request.body` would create a stream and slow down decoding, so
			// the content type tells whether there is a body.
			if (!receivedMediaType) {
				return execute(undefined, headers, headersValidated);
			}
			return decodeBody(
				reader.body(request, contentType),
				receivedMediaType,
			).then((body) => execute(body, headers, headersValidated), rejectBody);
		});
	};

	return (
		implementation,
		pathParams,
		request,
		target,
		signal,
		handleOptions,
	) => {
		// Errors reject instead of being thrown, so callers handle a value or a
		// promise, and V8 doesn't unwind them through the callers.
		try {
			const schemas = implementation.route.request;
			// The URL is only read when the route needs it, and params a router
			// attached to the request are used as they are.
			let params: Record<string, string> | undefined;
			if (pathParams.params.length > 0) {
				params = handleOptions?.params
					? assertPathParams(pathParams, handleOptions.params)
					: (readAttachedPathParams(pathParams, request) ??
						readPathParams(
							pathParams,
							readRequestPathname(reader.url(request)),
						));
			}

			const headers = schemas?.headers?.length
				? withNormalizedContentType(reader.headers(request))
				: undefined;
			const query = schemas?.query?.length
				? parseQuery(
						readRequestSearch(reader.url(request)),
						implementation.queryArrayKeys,
					)
				: undefined;

			const execute = (
				body: unknown,
				validHeaders: Record<string, string | undefined> | undefined,
				headersValidated: boolean,
			) =>
				mapMaybePromise(
					executeRoute(implementation, {
						request: { params, query, headers: validHeaders, body },
						signal,
						headersValidated,
						context: handleOptions?.context,
						disableRequestValidation,
						disableResponseValidation,
					}),
					(result) => writer.result(toHttpRouteResult(result, sse), target),
				);

			if (!schemas?.body) return execute(undefined, headers, false);
			return readBody(implementation, request, headers, handleOptions, execute);
		} catch (error) {
			return Promise.reject(error);
		}
	};
};

export type CompiledRoute = {
	method: HttpMethod;
	path: string;
	definition: InterceptedRoute;
	implementation: RuntimeImplementation;
	pathParams: PathParams;
	staticResponse?: SerializedHttpResponse | Response;
};

export const compileRouteTree = <TRequest extends object, TTarget, TOut>(
	implementations: RuntimeImplementationTree,
	options: CreateRouteHandlersOptions,
	reader: RequestReader<TRequest>,
	writer: ResponseWriter<TTarget, TOut>,
) => {
	const routes = flattenRouteImplementations(implementations).map(
		(implementation): CompiledRoute => {
			const path = resolveImplementationPath(implementation.route.path);
			return {
				method: implementation.route.method,
				path,
				definition: { ...implementation.route, path: path as AbsolutePath },
				implementation,
				pathParams: parsePathParams(path),
				staticResponse: implementation.isStatic
					? prepareStaticResponse(
							implementation,
							options.disableResponseValidation ?? false,
						)
					: undefined,
			};
		},
	);
	return {
		routes,
		dispatch: createDispatch(options, reader, writer),
	};
};
