import { RouteError, routeError, type } from "@better-rest/core";
import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";
import { call } from "./call.ts";
import { RequestValidationFailed } from "./errors.ts";
import { respond } from "./respond.ts";
import { sseEvent } from "./sse.ts";
import { route } from "../builder/routeBuilder.ts";

describe("call", () => {
	it("validates schema inputs, passes options, and returns unserialized output", async () => {
		const seen = vi.fn();
		const implementation = route
			.$context<{ user: string }>()
			.get("/items/:id")
			.params(type((value: { id: string }) => ({ id: Number(value.id) })))
			.response(
				type((value: string) => Number(value)),
				{
					headers: type((value: { total: number }) => ({
						total: value.total + 1,
					})),
				},
			)
			.handler((request) => {
				seen(request);
				return respond("2", { headers: { total: 1 }, cookies: ["a=1"] });
			});
		expect(
			await call(implementation, {
				params: { id: "1" },
				context: { user: "Ada" },
			}),
		).toEqual({
			status: 200,
			body: 2,
			headers: { "content-type": "application/json", total: 2 },
			cookies: ["a=1"],
		});
		const request = seen.mock.calls[0]![0];
		expect(request).toMatchObject({ params: { id: 1 } });
		expect(request.signal.aborted).toBe(false);
		expect(request.context).toEqual({ user: "Ada" });
	});

	it("passes the input's signal to the handler", async () => {
		const controller = new AbortController();
		const implementation = route
			.get("/:id")
			.handler(({ params, signal }) => ({ id: params.id, signal }));
		const { body } = await call(implementation, {
			params: { id: "1" },
			signal: controller.signal,
		});
		expect(body.id).toBe("1");
		expect(body.signal).toBe(controller.signal);
	});

	it("receives a returned Response as the fetch client does", async () => {
		const implementation = route.get("/").handler(
			() =>
				new Response("a,b", {
					status: 201,
					headers: { "content-type": "text/csv", "x-id": "1" },
				}),
		);
		expect(await call(implementation)).toEqual({
			status: 201,
			body: "a,b",
			headers: { "content-type": "text/csv", "x-id": "1" },
			cookies: [],
		});
	});

	it("rejects like the fetch client for defined, built-in and other errors", async () => {
		const NotFound = routeError("NOT_FOUND", {
			status: 404,
			data: type((id: number) => String(id)),
		});
		const thrown = vi.fn((): RouteError => new NotFound({ data: 1 }));
		const implementation = route
			.post("/")
			.body(type<{ id: number }>())
			.error(NotFound)
			.handler((): string => {
				throw thrown();
			});
		await expect(
			call(implementation, { body: { id: 1 } }),
		).rejects.toMatchObject({
			code: "NOT_FOUND",
			status: 404,
			data: "1",
			isDefined: true,
		});

		const rejecting: StandardSchemaV1 = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: () => ({ issues: [{ message: "invalid" }] }),
			},
		};
		const invalid = route
			.post("/")
			.body(rejecting)
			.handler(() => "ok");
		await expect(call(invalid, { body: {} })).rejects.toMatchObject({
			code: "REQUEST_VALIDATION_FAILED",
			status: 400,
			isDefined: false,
		});

		const defined = route
			.post("/")
			.body(rejecting)
			.error(RequestValidationFailed)
			.handler(() => "ok");
		await expect(call(defined, { body: {} })).rejects.toMatchObject({
			code: "REQUEST_VALIDATION_FAILED",
			status: 400,
			data: { body: [{ message: "invalid" }] },
			isDefined: true,
		});

		const gone = new RouteError("GONE", { status: 410 });
		thrown.mockImplementation(() => gone);
		await expect(call(implementation, { body: { id: 1 } })).rejects.toBe(gone);
		expect(gone.isDefined).toBe(false);
	});

	it("passes params of dynamic path segments without a params schema", async () => {
		const implementation = route
			.get("/items/:id")
			.handler(({ params }) => params.id);
		expect(await call(implementation, { params: { id: "1" } })).toMatchObject({
			body: "1",
		});
	});

	it("receives an omitted query and headers as empty objects, as over HTTP", async () => {
		const implementation = route
			.get("/items")
			.query(type<{ page?: string }>())
			.headers(type<{ "x-trace"?: string }>())
			.handler(({ query, headers }) => ({ query, headers }));
		expect(await call(implementation)).toMatchObject({
			body: { query: {}, headers: {} },
		});
	});

	it("yields stream items as SSE events", async () => {
		async function* values() {
			yield sseEvent(1, { id: "one" });
			yield 2;
		}
		const { body } = await call(route.get("/").handler(() => values()));
		const events = [];
		for await (const event of body) events.push(event);
		expect(events).toStrictEqual([{ data: 1, id: "one" }, { data: 2 }]);
	});
});
