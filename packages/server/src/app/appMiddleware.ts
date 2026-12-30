import type { ResolvedRoute, RouteError } from "@better-rest/core";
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
	type EncodedResult,
	type Sent,
} from "../pipeline/response.ts";
import type { SseOptions } from "../pipeline/sse.ts";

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
	/** The encoded body. Return it as it is, or send another with `respond()`. */
	readonly body: unknown;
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
	/** Builds a response with a status, headers or cookies. */
	respond: RouteRespond;
	/**
	 * Runs later middleware and the route, and returns the response. An error is
	 * already an error response, so it isn't thrown. Call it only once.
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

type BodyValue = EncodedResult["body"] | Response;

// What's sent, and the error it was made from.
type Reply = { sent: Sent; error?: RouteError | undefined };

const toAppResponse = ({ sent, error }: Reply): AppResponse => {
	if (sent instanceof Response) {
		const { status, headers, cookies } = toRawEnvelope(sent) as AppResponse;
		return { status, headers, cookies, body: sent, error };
	}
	const { status, body } = sent;
	const { headers, cookies } = splitHeaders(sent);
	if (body) {
		headers["content-type"] =
			"stream" in body ? eventStreamType : body.contentType;
	}
	return { status, headers, cookies, body, error };
};

const fromAppResponse = (returned: AppResponse): Sent => {
	const { status } = returned;
	const { headers, cookies } = splitHeaders(returned);
	if (hasNoBody(status)) {
		delete headers["content-type"];
		return { status, headers, cookies };
	}
	let body = returned.body as BodyValue;
	if (body instanceof Response) {
		return fromRawEnvelope({ status, headers, cookies, body });
	}
	if (body && "data" in body) {
		const contentType = headers["content-type"] ?? body.contentType;
		body = { data: body.data, contentType };
	}
	return { status, headers, cookies, body };
};

// A class, since V8 is slow to create an object literal with a getter.
class MiddlewareRequest implements AppMiddlewareRequest {
	readonly respond = respond;
	readonly request: AppMiddlewareRequest["request"];
	readonly route: AppMiddlewareRequest["route"];
	readonly next: AppMiddlewareRequest["next"];
	readonly #getContext: () => AppMiddlewareRequest["context"];

	constructor(
		request: AppMiddlewareRequest["request"],
		route: AppMiddlewareRequest["route"],
		getContext: () => AppMiddlewareRequest["context"],
		next: AppMiddlewareRequest["next"],
	) {
		this.request = request;
		this.route = route;
		this.#getContext = getContext;
		this.next = next;
	}

	get context() {
		return this.#getContext();
	}
}

export const runAppMiddleware = (
	middleware: readonly AppMiddleware[],
	{ request, route }: Pick<AppMiddlewareRequest, "request" | "route">,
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
		let received: Reply | undefined;
		let response: AppResponse | undefined;
		// Only middleware that calls `next()` needs the response in this form.
		const receive = (reply: Reply) => {
			try {
				response = toAppResponse(reply);
				received = reply;
			} catch (error) {
				received = fail(error);
				response = toAppResponse(received);
			}
			return response;
		};
		const next = () => {
			// The route can read the request's body only once.
			if (called) throw new Error("App middleware can call next() only once.");
			called = true;
			const reply = run(index + 1);
			return isThenable(reply) ? reply.then(receive) : receive(reply);
		};
		return attempt(
			() => callback(new MiddlewareRequest(request, route, getContext, next)),
			(returned) => {
				if (received && returned === response) return received;
				if (returned instanceof Response) return { sent: returned };
				if (isResponseEnvelope(returned)) {
					const { status = 200 } = returned;
					const body = hasNoBody(status) ? undefined : returned.body;
					const result = toImplicitResult(status, returned, body, sse);
					return { sent: encodeResult(result) };
				}
				return { sent: fromAppResponse(returned), error: returned.error };
			},
		);
	};
	const reply = run(0);
	return isThenable(reply) ? reply.then(({ sent }) => sent) : reply.sent;
};
