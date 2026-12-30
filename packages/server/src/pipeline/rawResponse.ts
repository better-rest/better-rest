import { addHeaders } from "./response.ts";
import { respond } from "./respond.ts";

type RawEnvelope = {
	body: ConstructorParameters<typeof Response>[0];
	status?: number;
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
	addHeaders({ headers, cookies }, (name, value) => result.append(name, value));
	return new Response(body, { status, headers: result });
};
