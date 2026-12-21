import {
	bodyAlreadyRead,
	type RequestReader,
} from "../pipeline/requestHandler.ts";

// The body was read when it can no longer be, so it is not reported as
// malformed.
const readFetchBody = (request: Request) => {
	if (request.bodyUsed) throw bodyAlreadyRead();
	return request;
};

type BunHeaders = Headers & {
	toJSON?: () => Record<string, string | string[]>;
};

// Bun's `toJSON()` builds the object natively, which is faster than iterating
// the headers. It lists `set-cookie` as an array, which is joined as Node joins
// it.
const readFetchHeaders = (request: Request): Record<string, string> => {
	const headers = request.headers as BunHeaders;
	if (!headers.toJSON) return Object.fromEntries(headers);
	const values = headers.toJSON();
	const cookies = values["set-cookie"];
	if (Array.isArray(cookies)) values["set-cookie"] = cookies.join(", ");
	return values as Record<string, string>;
};

export const fetchRequestReader: RequestReader<Request> = {
	url: (request) => request.url,
	contentType: (request) => request.headers.get("content-type") ?? "",
	headers: readFetchHeaders,
	body: readFetchBody,
};
