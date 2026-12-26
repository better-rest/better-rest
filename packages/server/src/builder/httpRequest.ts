/**
 * The parts of a request that every runtime has. A `Request` is one.
 *
 * @see {@link https://better-rest.dev/docs/middleware-and-context}
 */
export type HttpRequest = Pick<Request, "method" | "url"> & {
	/** The headers as they were sent, before validation. */
	readonly headers: Pick<Headers, "get" | "has"> & Iterable<[string, string]>;
};
