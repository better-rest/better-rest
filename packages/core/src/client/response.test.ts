import { RouteError } from "../contract/routeError.ts";
import { readResponse } from "./response.ts";

// Responses that aren't route errors reject with a plain Error.
const expectError = async (
	promise: Promise<unknown>,
	expected: object = {},
) => {
	const error = await promise.catch((caught: unknown) => caught);
	expect(error).toBeInstanceOf(Error);
	expect(error).not.toBeInstanceOf(RouteError);
	expect(error).toMatchObject(expected);
};

describe("client response decoding", () => {
	it("reads responses without a body", async () => {
		expect(
			await readResponse(new Response(null, { status: 204 })),
		).toMatchObject({ status: 204, body: undefined });
	});

	it("reads a response without a content type as text", async () => {
		// Bun doesn't add the text/plain default until it sends the response.
		const response = new Response("hello");
		response.headers.delete("content-type");
		const result = await readResponse(response);
		expect(result.body).toBe("hello");
	});

	it("rejects undecodable bodies as errors", async () => {
		await expectError(
			readResponse(
				new Response("{", {
					status: 201,
					headers: { "content-type": "application/json" },
				}),
			),
			{
				cause: expect.any(SyntaxError),
			},
		);
	});

	it("rejects streams without a body as errors", async () => {
		await expectError(
			readResponse(
				new Response(null, {
					headers: { "content-type": "text/event-stream" },
				}),
			),
		);
	});

	it("parses event streams", async () => {
		const response = await readResponse(
			new Response('data: {"n":1}\n\n', {
				headers: { "content-type": "text/event-stream; charset=utf-8" },
			}),
		);
		const events = [];
		for await (const event of response.body as AsyncIterable<unknown>)
			events.push(event);
		expect(events).toEqual([{ data: { n: 1 } }]);
	});
});

describe("client error responses", () => {
	const notFound = (body: unknown, status = 404) =>
		Response.json(body, { status, headers: { "x-retry": "2" } });

	it("rejects with the error's code, status, data and headers", async () => {
		const body = {
			code: "USER_NOT_FOUND",
			message: "Missing",
			data: { id: 1 },
		};
		const error = await readResponse(notFound(body)).catch(
			(value: unknown) => value,
		);
		expect(error).toBeInstanceOf(RouteError);
		expect(error).toMatchObject({
			code: "USER_NOT_FOUND",
			status: 404,
			message: "Missing",
			data: { id: 1 },
			headers: { "x-retry": "2" },
		});
	});

	it("rejects a body without a code as an error with the received response as its cause", async () => {
		await expectError(readResponse(notFound("Bad gateway", 502)), {
			message: expect.stringContaining("502"),
			cause: {
				status: 502,
				headers: { "content-type": "application/json", "x-retry": "2" },
				cookies: [],
				body: "Bad gateway",
			},
		});
	});

	it("reads set-cookie values as cookies instead of a header", async () => {
		const headers = new Headers({ "content-type": "application/json" });
		headers.append("set-cookie", "a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT");
		headers.append("set-cookie", "b=2");
		const response = await readResponse(
			new Response(JSON.stringify({ name: "Ada" }), { status: 201, headers }),
		);
		expect(response.cookies).toEqual([
			"a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT",
			"b=2",
		]);
		expect(response.headers).not.toHaveProperty("set-cookie");

		const error = await readResponse(
			Response.json(
				{ code: "SESSION_EXPIRED" },
				{ status: 401, headers: { "set-cookie": "session=; Max-Age=0" } },
			),
		).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(RouteError);
		expect(error).toMatchObject({ cookies: ["session=; Max-Age=0"] });
		expect((error as RouteError).headers).not.toHaveProperty("set-cookie");
	});
});
