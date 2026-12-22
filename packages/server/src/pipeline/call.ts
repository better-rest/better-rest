import type { ClientPromise, InferClientRequest } from "@better-rest/core";
import { readResponse } from "@better-rest/core/client";
import type {
	ClientRouteError,
	LocalResponse,
} from "@better-rest/core/contract";
import type { Merge } from "@better-rest/core/utils";
import type { InitialContextOf } from "../builder/routeBuilder.types.ts";
import type { ContextOption } from "./handleOptions.ts";
import {
	toRuntimeImplementation,
	type ImplementedRoute,
} from "../routing/match.ts";
import { executeRoute, type RouteResult } from "./executeRoute.ts";
import type { RequestSegments } from "./validation.ts";
import { toSseEvent } from "./sse.ts";

/**
 * What `call()` takes: the request of a client call, plus the route's initial
 * `context`.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/local-calls}
 */
export type CallInput<TRoute extends ImplementedRoute> = Merge<
	InferClientRequest<TRoute> &
		ContextOption<InitialContextOf<TRoute["~betterrest"]>>
>;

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

const callRoute = async (
	route: ImplementedRoute,
	input: { context?: object } | undefined,
) => {
	const implementation = toRuntimeImplementation(route["~betterrest"]);
	const { request } = implementation.route;
	const { context, params, body, query, headers } = (input ??
		{}) as RequestSegments & { context?: object };
	const result = await executeRoute(implementation, {
		params,
		// As over HTTP, the handler receives only what the route defines, and a
		// defined query and headers are at least `{}`.
		body: request?.body && body,
		query: request?.query && (query ?? {}),
		headers: request?.headers && (headers ?? {}),
		context,
	});
	// A returned `Response` is received as the fetch client receives it.
	return result instanceof Response
		? readResponse(result)
		: toCallResult(result);
};

/**
 * Runs one route in the same process, without HTTP.
 *
 * @remarks The request and response are validated, and middleware runs, as over
 * HTTP. Nothing is encoded or decoded, so the result is the handler's validated
 * output. It rejects like a client call.
 *
 * @see {@link https://better-rest.vercel.app/docs/client/local-calls}
 */
export function call<TRoute extends ImplementedRoute>(
	route: TRoute,
	...[input]: CallArgs<TRoute>
): CallResult<TRoute> {
	return callRoute(
		route,
		input as { context?: object } | undefined,
	) as CallResult<TRoute>;
}
