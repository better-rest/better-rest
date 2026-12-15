// The headers schema already checked a declared content type. Multipart needs
// no declaration, since Fetch generates the boundary for `FormData` and a call
// can't state it. A request without a content type has no body, which the body
// schema then validates.
export const acceptsRequestMediaType = (
	declared: unknown,
	receivedMediaType: string,
): boolean =>
	typeof declared === "string" ||
	!receivedMediaType ||
	receivedMediaType === "application/json" ||
	receivedMediaType === "multipart/form-data";
