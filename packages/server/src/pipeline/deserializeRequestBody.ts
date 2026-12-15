import type { BodyCodecRegistry, IncomingBody } from "@better-rest/core/codecs";
import { RouteError } from "@better-rest/core";
import type { MaybePromise } from "@better-rest/core/utils";
import { MalformedRequestBody } from "./errors.ts";

// A codec can throw a `RouteError` to send its own response, such as `413` for
// a body over its size limit. Anything else it throws means a malformed body.
const rejectBody = (error: unknown): never => {
	throw error instanceof RouteError ? error : new MalformedRequestBody();
};

// Takes the next step as `next`, so a request waits for one promise. Errors
// `next` throws are not codec errors.
export function deserializeRequestBody<T>(
	source: IncomingBody,
	mediaType: string,
	headers: Readonly<Record<string, string>> | undefined,
	codecs: BodyCodecRegistry,
	next: (body: unknown) => MaybePromise<T>,
): MaybePromise<T> {
	// Reading `request.body` would create a stream and slow down decoding, so a
	// request with a content type is always decoded, even when its body is empty.
	if (!mediaType) return next(undefined);

	let body: unknown;
	try {
		body = codecs.deserialize(source, mediaType, headers);
	} catch (error) {
		return rejectBody(error);
	}
	return body instanceof Promise ? body.then(next, rejectBody) : next(body);
}
