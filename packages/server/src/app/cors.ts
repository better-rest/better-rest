import type { HttpRequest } from "../builder/httpRequest.ts";
import { defineAppMiddleware, type AppMiddleware } from "./appMiddleware.ts";

/**
 * Options of `cors()`.
 *
 * @see {@link https://better-rest.dev/docs/server/included-middleware#cors}
 */
export type CorsOptions = {
	/** The allowed origins, or a function that decides. By default `"*"`. */
	origin?:
		| string
		| readonly string[]
		| ((origin: string, request: HttpRequest) => boolean | Promise<boolean>);
	/** Whether pages can send cookies. It needs an `origin` other than `"*"`. */
	credentials?: boolean;
	/** The allowed methods. By default, every method a route can have. */
	allowMethods?: readonly string[];
	/** The request headers that pages can send. By default, any. */
	allowHeaders?: readonly string[];
	/** The response headers that pages can read, besides the basic ones. */
	exposeHeaders?: readonly string[];
	/** How many seconds browsers can reuse the answer to a preflight request. */
	maxAge?: number;
};

/**
 * Creates app middleware that lets pages on other origins call the API (CORS),
 * and answers preflight requests.
 *
 * @see {@link https://better-rest.dev/docs/server/included-middleware#cors}
 */
export function cors({
	origin = "*",
	credentials,
	allowMethods = ["GET", "POST", "PUT", "PATCH", "DELETE"],
	allowHeaders,
	exposeHeaders,
	maxAge,
}: CorsOptions = {}): AppMiddleware {
	if (credentials && origin === "*") {
		throw new Error('CORS credentials need an origin other than "*".');
	}

	const findAllowedOrigin = async (request: HttpRequest) => {
		if (origin === "*") return "*";
		const sent = request.headers.get("origin");
		if (!sent) return undefined;
		const isAllowed =
			typeof origin === "function"
				? await origin(sent, request)
				: typeof origin === "string"
					? origin === sent
					: origin.includes(sent);
		return isAllowed ? sent : undefined;
	};

	return defineAppMiddleware(async ({ request, respond, next }) => {
		const allowedOrigin = await findAllowedOrigin(request);
		const headers: Record<string, string> = {};
		if (allowedOrigin) {
			headers["access-control-allow-origin"] = allowedOrigin;
			if (credentials) headers["access-control-allow-credentials"] = "true";
		}

		if (
			request.method === "OPTIONS" &&
			request.headers.has("access-control-request-method")
		) {
			headers.vary = "origin, access-control-request-headers";
			if (allowedOrigin) {
				headers["access-control-allow-methods"] = allowMethods.join(", ");
				const requestHeaders =
					allowHeaders?.join(", ") ??
					request.headers.get("access-control-request-headers");
				if (requestHeaders) {
					headers["access-control-allow-headers"] = requestHeaders;
				}
				if (maxAge !== undefined) {
					headers["access-control-max-age"] = String(maxAge);
				}
			}
			return respond(undefined, { status: 204, headers });
		}

		const response = await next();
		if (allowedOrigin && exposeHeaders?.length) {
			headers["access-control-expose-headers"] = exposeHeaders.join(", ");
		}
		// Also without an allowed origin, so a cache doesn't send that response to
		// an allowed one.
		if (origin !== "*") {
			const { vary } = response.headers;
			headers.vary = vary ? `${vary}, origin` : "origin";
		}
		return { ...response, headers: { ...response.headers, ...headers } };
	});
}
