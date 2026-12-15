/**
 * The promise a call returns, which also carries the type of its errors.
 *
 * @remarks An `async` function or `.then()` loses the error type. To keep it,
 * return the call directly and annotate the wrapper with `ClientPromise`.
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#with-safe}
 */
export type ClientPromise<TData, TError> = Promise<TData> & {
	readonly "~error"?: TError;
};

/** The result of {@link safe}: either `error` or `data` is set. */
export type SafeResult<TData, TError> =
	| { readonly error: TError; readonly data?: undefined }
	| { readonly data: TData; readonly error?: undefined };

/**
 * Turns a call into `{ data }` or `{ error }`, with the error typed for the
 * route.
 *
 * @example
 * ```ts
 * const { error, data } = await safe(
 * 	client.posts.get({ params: { id: "post_1" } }),
 * );
 * if (isDefinedError(error) && error.code === "POST_NOT_FOUND") {
 * 	console.log(error.data.id);
 * }
 * ```
 *
 * @see {@link https://better-rest.vercel.app/docs/errors#with-safe}
 */
export function safe<TData, TError = unknown>(
	promise: ClientPromise<TData, TError>,
): Promise<SafeResult<TData, TError>> {
	return promise.then(
		(data) => ({ data }),
		(error: TError) => ({ error }),
	);
}
