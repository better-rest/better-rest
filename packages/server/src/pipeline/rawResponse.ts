import { respond, type ResponseEnvelope } from "./respond.ts";

type RawEnvelope = ResponseEnvelope<Response, { status?: number }> & {
	headers?: Record<string, unknown>;
	cookies?: readonly string[];
};

// Lets middleware read and change a returned `Response` like any other
// response.
export const toRawEnvelope = (response: Response) => {
	const headers: Record<string, string> = {};
	for (const [name, value] of response.headers) {
		if (name !== "set-cookie") headers[name] = value;
	}
	// `respond()` rejects a `Response` body in user code, not here.
	return respond(response as unknown, {
		status: response.status,
		headers,
		cookies: response.headers.getSetCookie(),
	});
};

export const fromRawEnvelope = ({
	body,
	status,
	headers,
	cookies,
}: RawEnvelope): Response => {
	const result = new Headers();
	for (const name in headers) {
		const value = headers[name];
		if (value !== undefined) result.set(name, String(value));
	}
	for (const cookie of cookies ?? []) result.append("set-cookie", cookie);
	return new Response(body.body, { status, headers: result });
};
