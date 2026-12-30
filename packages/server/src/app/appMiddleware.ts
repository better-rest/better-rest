import type { ResolvedRoute, RouteError } from "@better-rest/core";
import { isAsyncIterable } from "@better-rest/core/body";
import { isThenable, type MaybePromise } from "@better-rest/core/utils";
import type { DefaultContext } from "../builder/context.ts";
import type { HttpRequest } from "../builder/httpRequest.ts";
import type { RouteRespond } from "../builder/routeBuilder.types.ts";
import {
	toImplicitResult,
	type RouteResult,
} from "../pipeline/executeRoute.ts";
import { fromRawEnvelope, toRawEnvelope } from "../pipeline/rawResponse.ts";
import {
	isResponseEnvelope,
	respond,
	type RespondOptions,
	type ResponseEnvelope,
} from "../pipeline/respond.ts";
import {
	addHeaders,
	encodeResult,
	eventStreamType,
	hasNoBody,
	toBodyInit,
	toResponse,
	type EncodedResult,
	type Sent,
} from "../pipeline/response.ts";
import { frameSseStream, type SseOptions } from "../pipeline/sse.ts";

/**
 * The response `next()` returns in app middleware.
 *
 * @see {@link https://better-rest.dev/docs/server/app-middleware#the-response}
 */
export type AppResponse = {
	readonly status: number;
	/** The headers by lowercase name, without the cookies. */
	readonly headers: Readonly<Record<string, string | undefined>>;
	/** `Set-Cookie` header values. */
	readonly cookies: readonly string[];
	/**
	 * The body as it's sent, such as a string of JSON. Return a copy with another
	 * to change it, which isn't validated. A stream can be read only once.
	 */
	readonly body:
		| string
		| ArrayBuffer
		| Uint8Array<ArrayBuffer>
		| Blob
		| URLSearchParams
		| ReadableStream<Uint8Array<ArrayBuffer>>
		| undefined;
	/** The error that the response was made from. It's never sent. */
	readonly error?: RouteError | undefined;
};

/**
 * What app middleware returns: the response of `next()`, a changed copy, or a
 * new response.
 */
export type AppMiddlewareResult =
	| AppResponse
	| ResponseEnvelope<unknown, RespondOptions>
	| Response;

// A class, since a spread leaves out its getters, in the type too.
declare class LazyContext {
	/**
	 * The app's initial context, typed by `DefaultContext`. It's a promise when the
	 * `context` function is async. When no route matches, it's created only if
	 * middleware reads it, which destructuring does.
	 */
	get context(): MaybePromise<Readonly<DefaultContext>>;
}

/** What app middleware receives. */
export type AppMiddlewareRequest = LazyContext & {
	/** The request as it was sent. */
	request: HttpRequest;
	/** The matched route's definition, or `undefined` when none matches. */
	route: ResolvedRoute | undefined;
	/**
	 * Finds the route that would serve another method or URL, such as the one that
	 * a CORS preflight asks about. It doesn't run the route.
	 */
	findRoute: (request: {
		/** Defaults to the request's method. */
		method?: string;
		/** Defaults to the request's URL. */
		url?: string;
	}) => ResolvedRoute | undefined;
	/** Builds a response with a status, headers or cookies. */
	respond: RouteRespond;
	/**
	 * Runs later middleware and the route, and returns the response. An error is
	 * already an error response, so it isn't thrown. Call it only once, since the
	 * route reads the request's body.
	 */
	next: () => MaybePromise<AppResponse>;
};

/**
 * Middleware that runs around every request an app serves. Create it with
 * {@link defineAppMiddleware}.
 *
 * @see {@link https://better-rest.dev/docs/server/app-middleware}
 */
export type AppMiddleware = (
	request: AppMiddlewareRequest,
) => MaybePromise<AppMiddlewareResult>;

/**
 * Defines middleware for `createApp()`, which runs around every request, also
 * when no route matches.
 *
 * @remarks Return the response of `next()` or a changed copy of it, or your own
 * from `respond()` or a Fetch `Response`.
 *
 * @see {@link https://better-rest.dev/docs/server/app-middleware}
 */
export function defineAppMiddleware(middleware: AppMiddleware): AppMiddleware {
	return middleware;
}

// Every runtime sends these, and checking others with `Headers` is slow on Node.
const plainName = /^[\w-]+$/;
const plainValue = /^[ -~]*$/;

// Throws for headers that the runtime would refuse to send, so middleware never
// sees a response that then fails.
const splitHeaders = ({
	headers,
	cookies,
}: Pick<EncodedResult, "headers" | "cookies">) => {
	const byName: Record<string, string> = {};
	const allCookies: string[] = [];
	addHeaders({ headers, cookies }, (name, value) => {
		if (!plainName.test(name) || !plainValue.test(value)) {
			new Headers().append(name, value);
		}
		if (name === "set-cookie") allCookies.push(value);
		else byName[name] = value;
	});
	return { headers: byName, cookies: allCookies };
};

// What's sent, and the error it was made from.
type Reply = { sent: Sent; error?: RouteError | undefined };

// `stream` is set once middleware uses a body that's streamed.
type Received = {
	reply: Reply;
	response: AppResponse;
	stream?: ReadableStream<Uint8Array<ArrayBuffer>> | null;
};

// Opens the stream only when middleware uses it, since runtimes send the original
// body faster.
const receiveStream = (
	reply: Reply,
	response: Omit<AppResponse, "body">,
	open: () => unknown,
): Received => {
	const received: Received = {
		reply,
		response: {
			...response,
			get body() {
				received.stream ??= open() as ReadableStream<
					Uint8Array<ArrayBuffer>
				> | null;
				return received.stream ?? undefined;
			},
		},
	};
	return received;
};

const receive = (reply: Reply): Received => {
	const { sent, error } = reply;
	if (sent instanceof Response) {
		const { status, headers, cookies } = toRawEnvelope(sent) as AppResponse;
		const response = { status, headers, cookies, error };
		return receiveStream(reply, response, () => sent.body);
	}
	const { status, body } = sent;
	const { headers, cookies } = splitHeaders(sent);
	const response = { status, headers, cookies, error };
	if (!body) return { reply, response: { ...response, body: undefined } };
	if ("stream" in body) {
		headers["content-type"] = eventStreamType;
		headers["cache-control"] ??= "no-cache";
		return receiveStream(reply, response, () =>
			toBodyInit(frameSseStream(body.stream, body.sse)),
		);
	}
	const { data, contentType } = body;
	// Only a `Response` has the boundary of a form.
	if (data instanceof FormData) {
		return receive({ sent: toResponse(sent), error });
	}
	headers["content-type"] = contentType;
	if (isAsyncIterable(data)) {
		return receiveStream(reply, response, () => toBodyInit(data));
	}
	const bytes = ArrayBuffer.isView(data)
		? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
		: data;
	return {
		reply,
		response: { ...response, body: bytes as AppResponse["body"] },
	};
};

// `new Response()` throws for a stream that was read, which has nothing to send.
const assertUnread = (body: unknown) =>
	body instanceof ReadableStream && new Response(body);

const fromAppResponse = (
	returned: AppResponse,
	received: Received | undefined,
): Sent => {
	const { status, body } = returned;
	const { headers, cookies } = splitHeaders(returned);
	if (hasNoBody(status)) {
		delete headers["content-type"];
		return { status, headers, cookies };
	}
	const sent =
		received && body === received.response.body
			? received.reply.sent
			: undefined;
	if (sent instanceof Response) {
		return fromRawEnvelope({ status, headers, cookies, body: sent.body });
	}
	assertUnread(body);
	if (sent) {
		let original = sent.body;
		if (original && "data" in original) {
			const contentType = headers["content-type"] ?? original.contentType;
			original = { data: original.data, contentType };
		}
		return { status, headers, cookies, body: original };
	}
	// It's the length of the earlier body, unless middleware changed it too.
	const length = received?.response.headers["content-length"];
	if (headers["content-length"] === length) delete headers["content-length"];
	if (body === undefined) {
		delete headers["content-type"];
		return { status, headers, cookies };
	}
	const contentType = headers["content-type"];
	// Fetch knows the type of a string, and leaves out one that it can't know.
	if (!contentType) return fromRawEnvelope({ status, headers, cookies, body });
	return { status, headers, cookies, body: { data: body, contentType } };
};

// A class, since V8 is slow to create an object literal with a getter.
class MiddlewareRequest implements AppMiddlewareRequest {
	readonly respond = respond;
	readonly request: AppMiddlewareRequest["request"];
	readonly route: AppMiddlewareRequest["route"];
	readonly findRoute: AppMiddlewareRequest["findRoute"];
	readonly next: AppMiddlewareRequest["next"];
	readonly #getContext: () => AppMiddlewareRequest["context"];

	constructor(
		request: AppMiddlewareRequest["request"],
		route: AppMiddlewareRequest["route"],
		findRoute: AppMiddlewareRequest["findRoute"],
		getContext: () => AppMiddlewareRequest["context"],
		next: AppMiddlewareRequest["next"],
	) {
		this.request = request;
		this.route = route;
		this.findRoute = findRoute;
		this.#getContext = getContext;
		this.next = next;
	}

	get context() {
		return this.#getContext();
	}
}

export const runAppMiddleware = (
	middleware: readonly AppMiddleware[],
	{
		request,
		route,
		findRoute,
	}: Pick<AppMiddlewareRequest, "request" | "route" | "findRoute">,
	getContext: () => AppMiddlewareRequest["context"],
	sse: SseOptions | undefined,
	handle: () => MaybePromise<RouteResult | Response>,
	fail: (error: unknown) => Reply,
): MaybePromise<Sent> => {
	// Catches at each level, so an error that middleware throws is a response to
	// the middleware before it too.
	const attempt = <T>(
		run: () => MaybePromise<T>,
		convert: (value: T) => Reply,
	): MaybePromise<Reply> => {
		try {
			const result = run();
			return isThenable(result)
				? result.then(convert).catch(fail)
				: convert(result);
		} catch (error) {
			return fail(error);
		}
	};
	const run = (index: number): MaybePromise<Reply> => {
		const callback = middleware[index];
		if (!callback) {
			return attempt(handle, (result) => ({ sent: encodeResult(result) }));
		}
		let called = false;
		let received: Received | undefined;
		// Only middleware that calls `next()` needs the response in this form.
		const toAppResponse = (reply: Reply) => {
			try {
				received = receive(reply);
			} catch (error) {
				received = receive(fail(error));
			}
			return received.response;
		};
		const next = () => {
			// The route can read the request's body only once.
			if (called) throw new Error("App middleware can call next() only once.");
			called = true;
			const reply = run(index + 1);
			return isThenable(reply)
				? reply.then(toAppResponse)
				: toAppResponse(reply);
		};
		return attempt(
			() =>
				callback(
					new MiddlewareRequest(request, route, findRoute, getContext, next),
				),
			(returned) => {
				if (received && returned === received.response) {
					assertUnread(received.stream);
					return received.reply;
				}
				if (returned instanceof Response) return { sent: returned };
				if (isResponseEnvelope(returned)) {
					const { status = 200 } = returned;
					const body = hasNoBody(status) ? undefined : returned.body;
					const result = toImplicitResult(status, returned, body, sse);
					return { sent: encodeResult(result) };
				}
				return {
					sent: fromAppResponse(returned, received),
					error: returned.error,
				};
			},
		);
	};
	const reply = run(0);
	return isThenable(reply) ? reply.then(({ sent }) => sent) : reply.sent;
};
