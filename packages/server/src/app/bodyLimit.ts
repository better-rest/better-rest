import { routeError } from "@better-rest/core";
import { defineAppMiddleware, type AppMiddleware } from "./appMiddleware.ts";

/**
 * Options of `bodyLimit()`.
 *
 * @see {@link https://better-rest.dev/docs/server/included-middleware#body-limit}
 */
export type BodyLimitOptions = {
	/** The largest request body to accept, in bytes. */
	maxSize: number;
};

const PayloadTooLarge = routeError("PAYLOAD_TOO_LARGE", {
	status: 413,
	message: "Request body too large.",
});

/**
 * Creates app middleware that refuses request bodies over a size with a `413`.
 *
 * @remarks It checks the declared `content-length` before the route runs, and
 * reads a body without one, such as a chunked body, up to the limit.
 *
 * @see {@link https://better-rest.dev/docs/server/included-middleware#body-limit}
 */
export function bodyLimit({ maxSize }: BodyLimitOptions): AppMiddleware {
	// Nothing is larger than `NaN`, such as from a missing environment variable.
	if (!(maxSize >= 0)) {
		throw new Error(`Invalid maxSize "${maxSize}". Use a number of bytes.`);
	}

	return defineAppMiddleware(async ({ request, next }) => {
		const length = request.headers.get("content-length");
		// With both headers, the body is chunked and the length means nothing.
		if (length !== null && !request.headers.has("transfer-encoding")) {
			if (Number(length) > maxSize) throw new PayloadTooLarge();
			return next();
		}
		// A framework that already read the body has a limit of its own.
		if (request.body && !request.bodyUsed) {
			let size = 0;
			for await (const chunk of request.body) {
				size += chunk.byteLength;
				if (size > maxSize) throw new PayloadTooLarge();
			}
		}
		return next();
	});
}
