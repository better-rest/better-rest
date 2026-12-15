import {
	isSerializedBody,
	type BodyCodecRegistry,
	type BodyValue,
	type SerializedBody,
} from "../codecs/index.ts";
import type { RouteDefinition } from "../contract/routeDefinition.ts";
import { joinPrefix, replacePathParams } from "../contract/path.ts";
import type { ClientTypeSource } from "./response.ts";
import type { AbsolutePath, HttpMethod } from "../contract/routeDefinition.ts";
import {
	intercept,
	type ClientInterceptor,
	type InterceptedRoute,
} from "./interceptor.ts";
import type { ClientRequestForDefinition } from "../contract/request.ts";

/**
 * Fetch options of a call, except the method, body and headers, which come from
 * the route and the request.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/fetch-client#fetch-options}
 */
export type FetchOptions = Omit<RequestInit, "method" | "body" | "headers">;

export type ClientFetchOptions = Omit<FetchOptions, "signal">;

/**
 * A function that sends requests, such as `fetch` or an app's `fetch`. Like
 * `fetch`, it receives fetch options as the second argument.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/fetch-client#custom-fetch}
 */
export type FetchLike = (
	request: Request,
	init?: RequestInit,
) => Promise<Response>;

/**
 * Headers added to every request: values, promises, or functions called for
 * each request.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/fetch-client#client-options}
 */
export type ClientHeaders = Record<string, unknown>;

type LiteralKeys<T> = {
	[K in keyof T]: string extends K
		? never
		: number extends K
			? never
			: symbol extends K
				? never
				: K;
}[keyof T];

type ResolvedHeaderValue<T> = T extends (...args: never[]) => infer TResult
	? Awaited<TResult>
	: Awaited<T>;

type ClientHeaderKeys<TClientHeaders extends ClientHeaders> = {
	[TKey in LiteralKeys<TClientHeaders>]: undefined extends ResolvedHeaderValue<
		TClientHeaders[TKey]
	>
		? never
		: TKey;
}[LiteralKeys<TClientHeaders>];

/**
 * What a call takes. A route without input takes only headers.
 *
 * @remarks Accepts a client route, a route, or a whole tree, which returns a
 * tree of types. When you pass a route, pass the type of the client's `headers`
 * as the second argument. The headers that the client sets then become
 * optional.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/fetch-client#type-helpers}
 */
export type InferClientRequest<
	T extends ClientTypeSource,
	TClientHeaders extends ClientHeaders = Record<never, string>,
> = T extends (...args: infer TArgs) => Promise<unknown>
	? // An omittable request is optional in the call, which adds `undefined`.
		WithoutFetchOptions<Exclude<TArgs[0], undefined>>
	: T extends { readonly "~betterrest": infer TRoute extends RouteDefinition }
		? ClientRequestForDefinition<TRoute, ClientHeaderKeys<TClientHeaders>>
		: {
				[K in keyof T]: T[K] extends ClientTypeSource
					? InferClientRequest<T[K], TClientHeaders>
					: never;
			};

type RequestArgs<TRequest> = {} extends TRequest
	? [request?: TRequest]
	: [request: TRequest];

type WithoutFetchOptions<T> = {
	[TKey in keyof T as TKey extends "fetchOptions" ? never : TKey]: T[TKey];
};

export type FetchArgs<
	E extends RouteDefinition = RouteDefinition,
	TClientHeaders extends ClientHeaders = Record<never, string>,
> = RequestArgs<
	ClientRequestForDefinition<
		E,
		ClientHeaderKeys<TClientHeaders>,
		{ fetchOptions?: FetchOptions }
	>
>;

type GroupedRequestInput = {
	body?: unknown;
	query?: unknown;
	params?: Record<string, unknown>;
	headers?: Record<string, unknown>;
	fetchOptions?: FetchOptions;
};

// Only the fields read while building a request, so tests can pass minimal routes.
type ClientRequestRoute = {
	method: HttpMethod;
	path: string;
	request?: { body?: readonly unknown[] };
};

const normalizeHeaders = (
	headers: Record<string, string> | undefined,
): Record<string, string> =>
	Object.fromEntries(
		Object.entries(headers ?? {}).map(([key, value]) => [
			key.toLowerCase(),
			value,
		]),
	);
const stringifyHeaders = (
	headers: Record<string, unknown> | undefined,
): Record<string, string> =>
	Object.fromEntries(
		Object.entries(headers ?? {}).flatMap(([key, value]) =>
			value === undefined ? [] : [[key, String(value)]],
		),
	);

const serializeParams = (
	route: ClientRequestRoute,
	params: Record<string, unknown> | undefined,
) =>
	replacePathParams(route.path, (key) => {
		const value = params?.[key];
		if (value === undefined) {
			throw new TypeError(
				`Missing path param "${key}" for route "${route.method} ${route.path}".`,
			);
		}
		// The URL parser drops an empty segment and resolves dot segments, even
		// encoded, so the request would reach another route.
		const segment = encodeURIComponent(String(value));
		if (segment === "" || segment === "." || segment === "..") {
			throw new TypeError(
				`Path param "${key}" for route "${route.method} ${route.path}" can't be "${segment}".`,
			);
		}
		return segment;
	});

const serializeQuery = (query: unknown) => {
	const searchParams = new URLSearchParams();
	for (const [key, value] of Object.entries(query ?? {})) {
		if (Array.isArray(value)) {
			for (const item of value) {
				searchParams.append(`${key}[]`, String(item));
			}
			continue;
		}

		if (value !== undefined) {
			searchParams.append(key, String(value));
		}
	}

	const search = searchParams.toString();
	return search ? `?${search}` : "";
};

export const constructBaseRequest = (
	origin: string | undefined,
	mountPath: AbsolutePath | undefined,
	route: ClientRequestRoute,
	args: GroupedRequestInput | undefined,
) => {
	const { body, query, params, headers } = args ?? {};
	const path = joinPrefix(
		mountPath,
		serializeParams(route, params) as AbsolutePath,
	);
	const url = `${origin ?? ""}${path}${serializeQuery(query)}`;
	const requestHeaders = normalizeHeaders(stringifyHeaders(headers));
	return {
		url,
		body: route.request?.body ? body : undefined,
		headers: requestHeaders,
	};
};

// Fetch sets the content type of `FormData`, with the boundary it generates.
const toRequestBody = (
	serialized: BodyValue | SerializedBody,
	contentType: string | undefined,
) => {
	const { body, headers } = isSerializedBody(serialized)
		? serialized
		: { body: serialized, headers: undefined };
	const requestHeaders: Record<string, string> = { ...headers };
	requestHeaders["content-type"] ??= contentType ?? "application/json";
	if (body instanceof FormData) delete requestHeaders["content-type"];
	return { body: body as RequestInit["body"], headers: requestHeaders };
};

export type ExecuteRequestOptions = {
	origin?: string;
	// Without a trailing slash.
	mountPath?: AbsolutePath;
	codecs: BodyCodecRegistry;
	fetch?: FetchLike;
	fetchOptions?: ClientFetchOptions;
	headers?: ClientHeaders;
	interceptors?: readonly ClientInterceptor[];
};

const resolveHeaders = async (
	headers: ClientHeaders,
): Promise<Record<string, string>> => {
	const entries = await Promise.all(
		Object.entries(headers).map(async ([name, value]) => {
			const resolved = await (typeof value === "function" ? value() : value);
			return resolved === undefined
				? undefined
				: ([name, String(resolved)] as const);
		}),
	);
	return Object.fromEntries(entries.filter((entry) => entry !== undefined));
};

// A stream body needs half duplex to be part of a `Request`. Only browsers
// resolve a URL without an origin, against the page.
const toRequest = (url: string, init: RequestInit, origin?: string) => {
	if (init.body instanceof ReadableStream) {
		(init as { duplex?: "half" }).duplex = "half";
	}
	try {
		return new Request(url, init);
	} catch (error) {
		if (origin !== undefined) throw error;
		throw new TypeError(
			"The client `origin` option is required outside browsers.",
			{ cause: error },
		);
	}
};

export const executeRequest = async (
	route: ClientRequestRoute,
	input: GroupedRequestInput | undefined,
	options: ExecuteRequestOptions,
): Promise<Response> => {
	const fetchOptions = input?.fetchOptions;
	const {
		url,
		body,
		headers: requestHeaders,
	} = constructBaseRequest(options.origin, options.mountPath, route, input);

	const clientHeaders = await resolveHeaders(options.headers ?? {});
	const outgoingHeaders: Record<string, string> = {
		...normalizeHeaders(clientHeaders),
		...requestHeaders,
	};
	const contentType = outgoingHeaders["content-type"];

	const serialized =
		body !== undefined
			? toRequestBody(
					await options.codecs.serialize(body, {
						...outgoingHeaders,
						// `FormData` is multipart, whatever the headers say.
						"content-type":
							body instanceof FormData
								? "multipart/form-data"
								: (contentType ?? "application/json"),
					}),
					contentType,
				)
			: undefined;
	// Options a `Request` does not keep, such as a runtime's own, reach fetch
	// only as its second argument. The signal is already on the `Request`.
	const { signal, ...callFetchOptions } = fetchOptions ?? {};
	const sendOptions = { ...options.fetchOptions, ...callFetchOptions };
	const headers = outgoingHeaders;
	// Fetch sets the content type itself for `FormData`.
	if (serialized) {
		delete headers["content-type"];
		Object.assign(headers, serialized.headers);
	}
	const init: RequestInit = {
		...sendOptions,
		method: route.method,
		body: serialized?.body,
		headers,
		signal,
	};
	const fetch: FetchLike =
		options.fetch ?? ((request, init) => globalThis.fetch(request, init));
	const send = Object.keys(sendOptions).length
		? (request: Request) => fetch(request, sendOptions)
		: (request: Request) => fetch(request);
	const request = toRequest(url, init, options.origin);
	return options.interceptors?.length
		? intercept(options.interceptors, route as InterceptedRoute, request, send)
		: send(request);
};
