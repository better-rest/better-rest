import { routeError } from "@better-rest/core";
import type { HttpRequest } from "../builder/httpRequest.ts";
import { defineAppMiddleware, type AppMiddleware } from "./appMiddleware.ts";

/**
 * Options of `csrf()`.
 *
 * @see {@link https://better-rest.dev/docs/server/included-middleware#csrf-protection}
 */
export type CsrfOptions = {
	/** Other origins whose pages can send any request. */
	trustedOrigins?: readonly string[];
};

const CrossOriginRequest = routeError("CROSS_ORIGIN_REQUEST", {
	status: 403,
	message: "Cross-origin request refused.",
});

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

// Follows Go: https://github.com/golang/go/blob/master/src/net/http/csrf.go
const isSameOrigin = ({ headers, url }: HttpRequest, origin: string | null) => {
	const site = headers.get("sec-fetch-site");
	// "none" is a request that the user started, not a page.
	if (site) return site === "same-origin" || site === "none";
	// Browsers send `Origin` with every unsafe request, so this isn't from a page.
	if (!origin) return true;
	// Browsers leave `Sec-Fetch-Site` out over plain HTTP, and old ones always do.
	// The scheme isn't compared, since a proxy that ends TLS hides it.
	const host = headers.get("host") ?? new URL(url).host;
	return origin.endsWith(`://${host}`);
};

/**
 * Creates app middleware that protects from cross-site request forgery (CSRF).
 * It refuses requests that a browser sends from another origin with a `403`,
 * except `GET`, `HEAD` and `OPTIONS`.
 *
 * @remarks It follows `CrossOriginProtection` in Go's standard library, so it
 * needs no tokens.
 *
 * @see {@link https://better-rest.dev/docs/server/included-middleware#csrf-protection}
 */
export function csrf({ trustedOrigins = [] }: CsrfOptions = {}): AppMiddleware {
	const trusted = new Set(trustedOrigins);
	return defineAppMiddleware(({ request, next }) => {
		if (safeMethods.has(request.method)) return next();
		const origin = request.headers.get("origin");
		if (isSameOrigin(request, origin) || (origin && trusted.has(origin))) {
			return next();
		}
		throw new CrossOriginRequest();
	});
}
