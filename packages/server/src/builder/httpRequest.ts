/**
 * The parts of a Fetch `Request` that work on every runtime.
 *
 * @remarks The route reads the body when it defines one, so its handler uses the
 * validated `body`. What app middleware and guards read before is kept for it.
 *
 * @see {@link https://better-rest.dev/docs/middleware-and-context#request}
 */
export type HttpRequest = Pick<
	Request,
	| "method"
	| "url"
	| "signal"
	| "body"
	| "bodyUsed"
	| "text"
	| "json"
	| "arrayBuffer"
	| "blob"
	| "formData"
> & {
	/** The headers as they were sent, before validation. */
	readonly headers: Pick<Headers, "get" | "has"> & Iterable<[string, string]>;
};

export type HttpRequestHead = Pick<
	HttpRequest,
	"method" | "url" | "headers" | "signal"
>;
