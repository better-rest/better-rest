import { route } from "../contract/routeBuilder.ts";
import { sse } from "../contract/sse.ts";
import { type } from "../standard-schema/type.ts";
import { routeError, RouteError } from "../contract/routeError.ts";
import { readResponse } from "./response.ts";

const defined = route
	.get("/")
	.response(type<{ name: string }>(), { status: 201 })["~betterrest"];
const decode = (response: Response) => readResponse(response, defined);
// Responses outside the contract reject with a plain Error, not a RouteError.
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
		const definition = route.get("/").response({ status: 204 })["~betterrest"];
		expect(
			await readResponse(new Response(null, { status: 204 }), definition),
		).toMatchObject({ status: 204, body: undefined });
	});

	it("reads a response without a content type as text", async () => {
		const definition = route.get("/").response(type())["~betterrest"];
		// Bun doesn't add the text/plain default until it sends the response.
		const response = new Response("hello");
		response.headers.delete("content-type");
		const result = await readResponse(response, definition);
		expect(result.body).toBe("hello");
	});

	it("rejects undecodable bodies and unknown statuses as errors", async () => {
		await expectError(
			decode(
				new Response("{", {
					status: 201,
					headers: { "content-type": "application/json" },
				}),
			),
			{
				cause: expect.any(SyntaxError),
			},
		);
		await expectError(decode(Response.json({ name: "Ada" }, { status: 202 })));
	});

	it.each(["wrong content type", "missing body"])(
		"rejects streams with %s as errors",
		async (failure) => {
			const definition = route.get("/").response(sse(type<number>()))[
				"~betterrest"
			];
			const response =
				failure === "missing body"
					? new Response(null, {
							headers: { "content-type": "text/event-stream" },
						})
					: Response.json(1);
			await expectError(readResponse(response, definition));
		},
	);

	it("rejects event streams the route does not define without reading them", async () => {
		const cancel = vi.fn();
		const stream = () =>
			new Response(new ReadableStream({ cancel }), {
				status: 202,
				headers: { "content-type": "text/event-stream" },
			});
		await expectError(decode(stream()));
		const json = route.get("/").response(type<string>())["~betterrest"];
		const ok = new Response(new ReadableStream({ cancel }), {
			headers: { "content-type": "text/event-stream" },
		});
		await expectError(readResponse(ok, json));
		expect(cancel).toHaveBeenCalledTimes(2);
	});

	it("parses event streams without a definition", async () => {
		const response = await readResponse(
			new Response('data: {"n":1}\n\n', {
				headers: { "content-type": "text/event-stream; charset=utf-8" },
			}),
			route.get("/")["~betterrest"],
		);
		const events = [];
		for await (const event of response.body as AsyncIterable<unknown>)
			events.push(event);
		expect(events).toEqual([{ data: { n: 1 } }]);
	});
});

describe("client error responses", () => {
	const UserNotFound = routeError("USER_NOT_FOUND", {
		status: 404,
		data: type<{ id: number }>(),
	});
	const definition = route.get("/").error(UserNotFound)["~betterrest"];
	const read = (response: Response) => readResponse(response, definition);
	const notFound = (body: unknown, status = 404) =>
		Response.json(body, { status, headers: { "x-retry": "2" } });

	it("rejects with the defined error with its data and headers", async () => {
		const body = {
			code: "USER_NOT_FOUND",
			message: "Missing",
			data: { id: 1 },
		};
		const error = await read(notFound(body)).catch((value: unknown) => value);
		expect(error).toBeInstanceOf(RouteError);
		expect(error).toMatchObject({
			code: "USER_NOT_FOUND",
			status: 404,
			message: "Missing",
			data: { id: 1 },
			headers: { "x-retry": "2" },
			isDefined: true,
		});
	});

	it.each([
		[
			"an unknown code",
			{ code: "GONE", message: "Gone", data: { id: 1 } },
			404,
			"Gone",
		],
	])(
		"rejects %s as an untyped error with the received values",
		async (_case, body, status, message) => {
			const error = await read(notFound(body, status)).catch(
				(value: unknown) => value,
			);
			expect(error).toBeInstanceOf(RouteError);
			expect(error).toMatchObject({
				code: body.code,
				status,
				message,
				data: "data" in body ? body.data : undefined,
				headers: { "x-retry": "2" },
				isDefined: false,
			});
		},
	);

	it("rejects a defined code with another status as a contract mismatch", async () => {
		await expectError(read(notFound({ code: "USER_NOT_FOUND" }, 410)));
	});

	it("rejects a body without a code as an error with the received response as its cause", async () => {
		await expectError(read(notFound("Bad gateway", 502)), {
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
		const response = await decode(
			new Response(JSON.stringify({ name: "Ada" }), { status: 201, headers }),
		);
		expect(response.cookies).toEqual([
			"a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT",
			"b=2",
		]);
		expect(response.headers).not.toHaveProperty("set-cookie");

		const error = await decode(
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
