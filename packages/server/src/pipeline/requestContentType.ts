/**
 * Whether a route accepts the media type of a request body. A route whose
 * validated headers declare a content type accepts it, since the headers schema
 * already checked it. Otherwise a route accepts JSON and multipart. Multipart
 * needs no declaration, since Fetch generates the boundary for `FormData` and
 * a call can't state it. A request without a content type has no body, which
 * the body schema then validates.
 */
export const acceptsRequestMediaType = (
	declared: unknown,
	receivedMediaType: string,
): boolean =>
	typeof declared === "string" ||
	!receivedMediaType ||
	receivedMediaType === "application/json" ||
	receivedMediaType === "multipart/form-data";
