import type { ResolvedRoute } from "@better-rest/core";
import { isThenable, type MaybePromise } from "@better-rest/core/utils";
import type { HttpRequest } from "../builder/httpRequest.ts";
import type { RouteRespond } from "../builder/routeBuilder.types.ts";
import { toImplicitResult } from "../pipeline/executeRoute.ts";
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
};

/**
 * What app middleware returns: the response of `next()`, a changed copy, or a
 * new response.
 */
export type AppMiddlewareResult =
	| AppResponse
	| ResponseEnvelope<unknown, RespondOptions>
	| Response;

/** What app middleware receives. */
export type AppMiddlewareRequest<TArgs extends unknown[] = unknown[]> = {
	/** The request as it was sent. */
	request: HttpRequest;
	/** The matched route's definition, or `undefined` when none matches. */
	route: ResolvedRoute | undefined;
	/** What was passed after the request, such as Cloudflare Workers' `env`. */
	args: TArgs;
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
export type AppMiddleware<TArgs extends unknown[] = unknown[]> = (
	request: AppMiddlewareRequest<TArgs>,
) => MaybePromise<AppMiddlewareResult>;

/**
 * Defines middleware for `createApp()`, which runs around every request, also
 * when no route matches.
 *
 * @remarks Return the response of `next()` or a changed copy of it, or your own
 * from `respond()` or a Fetch `Response`.
 * The type argument declares what's passed after the request.
 *
 * @see {@link https://better-rest.dev/docs/server/app-middleware}
 */
export function defineAppMiddleware<TArgs extends unknown[] = unknown[]>(
	middleware: AppMiddleware<TArgs>,
): AppMiddleware<TArgs> {
	return middleware;
}

// Throws for headers that the runtime would refuse to send, so middleware never
// sees a response that then fails.
const splitHeaders = ({
	headers,
	cookies,
}: Pick<EncodedResult, "headers" | "cookies">) => {
	const checked = new Headers();
	const byName: Record<string, string> = {};
	const allCookies: string[] = [];
	addHeaders({ headers, cookies }, (name, value) => {
		checked.append(name, value);
		if (name === "set-cookie") allCookies.push(value);
		else byName[name] = value;
	});
	return { headers: byName, cookies: allCookies };
};

type BodyValue = EncodedResult["body"] | Response;

const toAppResponse = (sent: Sent): AppResponse => {
	if (sent instanceof Response) {
		const { status, headers, cookies } = toRawEnvelope(sent) as AppResponse;
		return { status, headers, cookies, body: sent };
	}
	const { status, body } = sent;
	const { headers, cookies } = splitHeaders(sent);
	if (body) {
		headers["content-type"] =
			"stream" in body ? eventStreamType : body.contentType;
	}
	return { status, headers, cookies, body };
};

// What's sent, and what middleware sees of it.
type Reply = { sent: Sent; response: AppResponse };

export const toReply = (sent: Sent): Reply => ({
	sent,
	response: toAppResponse(sent),
});

// Fetch refuses to create a response with a body for these.
const hasNoBody = (status: number) =>
	status === 204 || status === 205 || status === 304;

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

export const runAppMiddleware = (
	middleware: readonly AppMiddleware[],
	request: Omit<AppMiddlewareRequest, "next" | "respond">,
	sse: SseOptions | undefined,
	handle: () => MaybePromise<Sent>,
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
		if (!callback) return attempt(handle, toReply);
		let called = false;
		let received: Reply | undefined;
		const receive = (reply: Reply) => {
			received = reply;
			return reply.response;
		};
		const next = () => {
			// The route can read the request's body only once.
			if (called) throw new Error("App middleware can call next() only once.");
			called = true;
			const reply = run(index + 1);
			return isThenable(reply) ? reply.then(receive) : receive(reply);
		};
		return attempt(
			() => callback({ ...request, respond, next }),
			(returned) => {
				if (returned instanceof Response) return toReply(returned);
				if (isResponseEnvelope(returned)) {
					const { status = 200 } = returned;
					const body = hasNoBody(status) ? undefined : returned.body;
					return toReply(
						encodeResult(toImplicitResult(status, returned, body, sse)),
					);
				}
				return returned === received?.response
					? received
					: toReply(fromAppResponse(returned));
			},
		);
	};
	const reply = run(0);
	return isThenable(reply) ? reply.then(({ sent }) => sent) : reply.sent;
};
