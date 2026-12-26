import { isAsyncIterable } from "@better-rest/core/body";
import { isThenable } from "@better-rest/core/utils";
import type { RuntimeImplementation } from "../routing/match.ts";
import {
	normalizeHandlerResult,
	type PipelineOptions,
	type RouteResult,
} from "./executeRoute.ts";
import { toResponse } from "./response.ts";

// Runs when the routes are compiled, so failures throw then instead of on a
// request.
export const prepareStaticResult = (
	implementation: RuntimeImplementation,
	options: PipelineOptions,
): RouteResult | Response => {
	// The handler of a static route returns its value without its arguments.
	const value = implementation.handler(undefined as never);
	const result = normalizeHandlerResult(implementation, value, options);
	if (isThenable(result)) {
		throw new Error("Static responses must validate synchronously.");
	}
	if (result instanceof Response) return result;
	const { body } = result;
	if (body && ("stream" in body || isAsyncIterable(body.value))) {
		throw new Error("Static responses can't be streams.");
	}
	toResponse(result);
	return result;
};
