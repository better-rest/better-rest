import type { ClientPromise, InferClientRequest } from "@better-rest/core";
import { readResponse, toResponseError } from "@better-rest/core/client";
import type {
	ClientRouteError,
	LocalResponse,
} from "@better-rest/core/contract";
import type { Merge } from "@better-rest/core/utils";
import type { InitialContextOf } from "../builder/routeBuilder.types.ts";
import type { HttpRequest } from "../builder/httpRequest.ts";
import type { ContextOption } from "../builder/context.ts";
import {
	toRuntimeImplementation,
	type ImplementedRoute,
} from "../routing/match.ts";
import { executeRoute, type RouteResult } from "./executeRoute.ts";
import {
	readFormFields,
	validateRequestSegments,
	type RequestSegments,
} from "./validation.ts";
import { PlainHeaders } from "./plainHeaders.ts";
import { ServedRequest } from "./servedRequest.ts";
import { toSseEvent } from "./sse.ts";

/**
 * What `call()` takes: the input of a client call, plus the route's initial
 * `context` and the raw `request`.
 *
 * @see {@link https://better-rest.dev/docs/client/local-calls}
 */
export type CallInput<TRoute extends ImplementedRoute> = Merge<
	InferClientRequest<TRoute> &
		ContextOption<InitialContextOf<TRoute["~betterrest"]>> &
		RequestOption
>;

/** The raw request of a call without HTTP. */
export type RequestOption = {
	/**
	 * The `request` that middleware and the handler receive, such as to pass on
	 * the headers of the one being served. It isn't read as input, and has no body.
	 * What it leaves out defaults to the route's method and path, and a `signal`
	 * that never aborts. `call()` sets its own `headers` over these.
	 */
	request?: Partial<Pick<HttpRequest, "method" | "url" | "headers" | "signal">>;
};

type CallArgs<TRoute extends ImplementedRoute> =
	{} extends CallInput<TRoute>
		? [input?: CallInput<TRoute>]
		: [input: CallInput<TRoute>];

const toSseEvents = async function* (stream: AsyncIterable<unknown>) {
	for await (const item of stream) yield toSseEvent(item);
};

// Mirrors the fetch client, which receives the content type that is sent.
const toCallResult = ({
	status,
	headers = {},
	cookies = [],
	body,
}: RouteResult) => ({
	status,
	headers: body
		? {
				"content-type":
					"stream" in body ? "text/event-stream" : body.contentType,
				...headers,
			}
		: headers,
	cookies,
	body: body && ("stream" in body ? toSseEvents(body.stream) : body.value),
});

// The conditional keeps editors from displaying this alias instead of the resolved promise.
type CallResult<TRoute extends ImplementedRoute> = TRoute extends unknown
	? ClientPromise<
			LocalResponse<TRoute["~betterrest"]>,
			ClientRouteError<TRoute["~betterrest"], "local"> | Error
		>
	: never;

const noBody = {
	contentType: () => "",
	body: () => new Response(),
	bodyChunks: () => null,
	bodyUsed: () => false,
};

type AnyCallInput = RequestSegments & { context?: object } & RequestOption;

// Agent tools use it instead of `call()`, so the headers that a model writes don't
// reach the request, whose headers guards trust.
export const callRoute = async (
	route: ImplementedRoute,
	input: object | undefined,
) => {
	const implementation = toRuntimeImplementation(route["~betterrest"]);
	const { requestSchemas, formArrayKeys, route: definition } = implementation;
	const defined = definition.request;
	const { context, params, body, query, headers, request } = (input ??
		{}) as AnyCallInput;
	const result = await executeRoute(
		implementation,
		new ServedRequest(undefined, noBody, {
			method: request?.method ?? definition.method,
			url: request?.url ?? `http://localhost${definition.path ?? "/"}`,
			headers: request?.headers ?? new Headers(),
			get signal() {
				return request?.signal ?? new AbortController().signal;
			},
		}),
		context,
		() => {
			const segments: RequestSegments = {
				params,
				// As over HTTP, the handler receives only what the route defines, and a
				// defined query and headers are at least `{}`.
				body:
					defined?.body &&
					(formArrayKeys ? readFormFields(body, formArrayKeys) : body),
				query: defined?.query && (query ?? {}),
				headers: defined?.headers && (headers ?? {}),
			};
			return requestSchemas
				? validateRequestSegments(requestSchemas, segments)
				: segments;
		},
	);
	// A returned `Response` is received as the fetch client receives it.
	if (result instanceof Response) return readResponse(result);
	const response = toCallResult(result);
	if (response.status > 299) throw toResponseError(response);
	return response;
};

// As over HTTP, guards read the headers of the call from the request.
const callWithHeaders = async (
	route: ImplementedRoute,
	input: object | undefined,
) => {
	const { headers, request } = (input ?? {}) as AnyCallInput;
	if (!headers) return callRoute(route, input);
	const merged = Object.fromEntries(request?.headers ?? []);
	for (const [name, value] of Object.entries(headers)) {
		if (value !== undefined) merged[name.toLowerCase()] = String(value);
	}
	const { method, url, signal } = request ?? {};
	return callRoute(route, {
		...input,
		request: { method, url, signal, headers: new PlainHeaders(merged) },
	});
};

/**
 * Runs one route in the same process, without HTTP.
 *
 * @remarks The request and response are validated, and middleware runs, as over
 * HTTP. Nothing is encoded or decoded, so the result is the handler's validated
 * output. It rejects like a client call.
 *
 * @see {@link https://better-rest.dev/docs/client/local-calls}
 */
export function call<TRoute extends ImplementedRoute>(
	route: TRoute,
	...[input]: CallArgs<TRoute>
): CallResult<TRoute> {
	return callWithHeaders(route, input) as CallResult<TRoute>;
}
