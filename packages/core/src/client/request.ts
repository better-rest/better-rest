import { contentTypeFor, encodeBody } from "../body.ts";
import type { RouteDefinition } from "../contract/routeDefinition.ts";
import { joinPrefix, replacePathParams } from "../contract/path.ts";
import type { ClientTypeSource } from "./response.ts";
import type { AbsolutePath, CalledRoute } from "../contract/routeDefinition.ts";
import type { ClientRequestForDefinition } from "../contract/request.ts";

/**
 * Fetch options of a call, except the method, body and headers, which come from
 * the route and the request.
 *
 * @see {@link https://better-rest.dev/docs/client/fetch-client#fetch-options}
 */
export type FetchOptions = Omit<RequestInit, "method" | "body" | "headers">;

export type ClientFetchOptions = Omit<FetchOptions, "signal">;

/**
 * A function that sends requests, such as `fetch` or an app's `fetch`. Like
 * `fetch`, it receives fetch options as the second argument.
 *
 * @remarks It returns the response before the client reads it, error responses
 * included. A body can be sent once, so to retry, send a clone of the request
 * first.
 *
 * @see {@link https://better-rest.dev/docs/client/fetch-client#custom-fetch}
 */
export type FetchLike = (
	request: Request,
	init: RequestInit | undefined,
	/**
	 * The called route's definition. With an extracted contract, it has little
	 * more than the method and path.
	 */
	route: CalledRoute,
) => Promise<Response>;

/**
 * Headers added to every request: values, promises, or functions called for
 * each request.
 *
 * @see {@link https://better-rest.dev/docs/client/fetch-client#client-options}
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
 * @see {@link https://better-rest.dev/docs/client/fetch-client#type-helpers}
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

// Names are lowercase, so a call's header replaces the client's.
const setHeaders = (
	headers: Record<string, string>,
	values: Record<string, unknown> | undefined,
) => {
	for (const [name, value] of Object.entries(values ?? {})) {
		if (value !== undefined) headers[name.toLowerCase()] = String(value);
	}
};

const serializeParams = (
	route: CalledRoute,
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

// `append()` makes every value a string, except a file in `FormData`.
const appendFields = <
	TTarget extends { append: (name: string, value: string) => void },
>(
	target: TTarget,
	fields: unknown,
): TTarget => {
	for (const [key, value] of Object.entries(fields ?? {})) {
		if (value === undefined) continue;
		for (const item of Array.isArray(value) ? value : [value]) {
			target.append(key, item);
		}
	}
	return target;
};

const serializeQuery = (query: unknown) => {
	const search = appendFields(new URLSearchParams(), query).toString();
	return search ? `?${search}` : "";
};

const buildUrl = (
	{ origin = "", mountPath }: ExecuteRequestOptions,
	route: CalledRoute,
	input: GroupedRequestInput | undefined,
) => {
	const path = serializeParams(route, input?.params) as AbsolutePath;
	return `${origin}${joinPrefix(mountPath, path)}${serializeQuery(input?.query)}`;
};

export type ExecuteRequestOptions = {
	origin?: string;
	// Without a trailing slash.
	mountPath?: AbsolutePath;
	fetch?: FetchLike;
	fetchOptions?: ClientFetchOptions;
	headers?: ClientHeaders;
};

const resolveHeaders = async (headers: ClientHeaders) =>
	Object.fromEntries(
		await Promise.all(
			Object.entries(headers).map(async ([name, value]) => [
				name,
				await (typeof value === "function" ? value() : value),
			]),
		),
	) as Record<string, unknown>;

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
	route: CalledRoute,
	input: GroupedRequestInput | undefined,
	options: ExecuteRequestOptions,
): Promise<Response> => {
	const url = buildUrl(options, route, input);
	const headers: Record<string, string> = {};
	setHeaders(headers, await resolveHeaders(options.headers ?? {}));
	setHeaders(headers, input?.headers);

	const body =
		route.form && !(input?.body instanceof FormData)
			? appendFields(new FormData(), input?.body)
			: input?.body;
	let encoded: RequestInit["body"];
	if (body !== undefined) {
		const contentType = contentTypeFor(body, headers["content-type"]);
		encoded = encodeBody(body, contentType) as RequestInit["body"];
		// Fetch sets the content type of `FormData`, with the boundary it generates.
		if (body instanceof FormData) delete headers["content-type"];
		else headers["content-type"] = contentType;
	}
	// Options a `Request` does not keep, such as a runtime's own, reach fetch
	// only as its second argument. The signal is already on the `Request`.
	const { signal, ...callFetchOptions } = input?.fetchOptions ?? {};
	const sendOptions = { ...options.fetchOptions, ...callFetchOptions };
	const init: RequestInit = {
		...sendOptions,
		method: route.method,
		body: encoded,
		headers,
		signal,
	};
	const fetch: FetchLike =
		options.fetch ?? ((request, init) => globalThis.fetch(request, init));
	return fetch(
		toRequest(url, init, options.origin),
		Object.keys(sendOptions).length ? sendOptions : undefined,
		route,
	);
};
