import type { BodyCodecRegistry, IncomingBody } from "@better-rest/core/codecs";
import { RouteError } from "@better-rest/core";
import type { MaybePromise } from "@better-rest/core/utils";
import { MalformedRequestBody } from "./errors.ts";

type DeserializedRequestBody =
	| { body: unknown; rejection: undefined }
	| { body: undefined; rejection: RouteError };

const noBody: DeserializedRequestBody = {
	body: undefined,
	rejection: undefined,
};

const toDeserialized = (body: unknown): DeserializedRequestBody => ({
	body,
	rejection: undefined,
});

// A codec can throw a `RouteError` to send its own response, such as `413` for
// a body over its size limit. Anything else it throws means a malformed body.
const toInvalidBody = (error: unknown): DeserializedRequestBody => ({
	body: undefined,
	rejection: error instanceof RouteError ? error : new MalformedRequestBody(),
});

export function deserializeRequestBody(
	source: IncomingBody,
	mediaType: string,
	headers: Readonly<Record<string, string>> | undefined,
	codecs: BodyCodecRegistry,
): MaybePromise<DeserializedRequestBody> {
	// Reading `request.body` would create a stream and slow down decoding, so a
	// request with a content type is always decoded, even when its body is empty.
	if (!mediaType) return noBody;

	try {
		const body = codecs.deserialize(source, mediaType, headers);
		return body instanceof Promise
			? body.then(toDeserialized, toInvalidBody)
			: toDeserialized(body);
	} catch (error) {
		return toInvalidBody(error);
	}
}
