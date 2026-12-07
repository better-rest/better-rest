import {
	isAsyncIterable,
	type BodyCodecRegistry,
} from "@better-rest/core/codecs";
import type { MaybePromise } from "@better-rest/core/utils";
import type { RuntimeImplementation } from "../routing/match.ts";
import {
	normalizeHandlerResult,
	type HttpRouteResult,
} from "./handleHttpRoute.ts";
import {
	serializeHttpResponseParts,
	type SerializedHttpResponse,
} from "./serializeHttpRouteResult.ts";

/**
 * Runs the handler of a static route once, and validates and serializes its
 * response, throwing when the routes are compiled instead of on a request.
 * Returns the parts every response of the route is written from, or the
 * returned `Response` to clone.
 */
export const prepareStaticResponse = (
	implementation: RuntimeImplementation,
	codecs: BodyCodecRegistry,
	disableResponseValidation: boolean,
): SerializedHttpResponse | Response => {
	const { method, path } = implementation.route;
	const name = `"${method} ${path}"`;
	// Each step must complete synchronously, so failures throw here.
	const prepare = <T>(step: () => MaybePromise<T>): T => {
		let value: MaybePromise<T>;
		try {
			value = step();
		} catch (error) {
			throw new Error(`Static response of route ${name} is invalid.`, {
				cause: error,
			});
		}
		if (!(value instanceof Promise)) return value;
		value.catch(() => {});
		throw new Error(
			`Static response of route ${name} must validate and serialize synchronously. Use .handler() for async response schemas and codecs.`,
		);
	};

	// The handler of a static route returns its value without reading the request.
	const value = (implementation.handler as () => unknown)();
	// A `Response` is cloned for every request, so the original is never read.
	if (value instanceof Response) return value;
	// Types reject stream values, so the result has no stream to frame.
	const result = prepare(() =>
		normalizeHandlerResult(implementation, value, disableResponseValidation),
	) as HttpRouteResult;
	const parts = prepare(() => serializeHttpResponseParts(result, codecs));
	const { body } = parts;
	// Other bodies are read again for every response, but a stream only once,
	// and a codec may serialize any value to one.
	if (body instanceof ReadableStream || isAsyncIterable(body)) {
		throw new Error(
			`Static response of route ${name} cannot serialize to a stream, which can be sent only once.`,
		);
	}
	return parts;
};
