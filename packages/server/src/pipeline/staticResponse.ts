import { isAsyncIterable } from "@better-rest/core/body";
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

// Runs when the routes are compiled, so failures throw then instead of on a
// request.
export const prepareStaticResponse = (
	implementation: RuntimeImplementation,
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
			`Static response of route ${name} must validate synchronously. Use .handler() for async response schemas.`,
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
	const parts = prepare(() => serializeHttpResponseParts(result));
	const { body } = parts;
	// Other bodies are read again for every response, but a stream only once.
	if (body instanceof ReadableStream || isAsyncIterable(body)) {
		throw new Error(
			`Static response of route ${name} cannot be a stream, which can be sent only once.`,
		);
	}
	return parts;
};
