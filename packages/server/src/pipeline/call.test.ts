import { form, RouteError, routeError, type } from "@better-rest/core";
import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";
import { call } from "./call.ts";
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
		expect(request.context).toEqual({ user: "Ada" });
	});

	it("reads FormData of a form body as over HTTP", async () => {
		const create = route
			.post("/")
			.body(form(type<{ title: string }>()))
			.handler(({ body }) => body);
		const formData = new FormData();
		formData.set("title", "Hello");
		for (const body of [formData, { title: "Hello" }]) {
			expect((await call(create, { body })).body).toEqual({ title: "Hello" });
		}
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

	it("rejects like the fetch client for a returned error status", async () => {
		const implementation = route
			.get("/")
			.handler(() => respond({ reason: "missing" }, { status: 404 }));
		await expect(call(implementation)).rejects.toMatchObject({
			cause: { status: 404, body: { reason: "missing" } },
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
			code: "BAD_REQUEST",
			status: 400,
		});

		const gone = new RouteError("GONE", { status: 410 });
		thrown.mockImplementation(() => gone);
		await expect(call(implementation, { body: { id: 1 } })).rejects.toBe(gone);
	});

	it("passes the request it's given, with defaults for what it leaves out", async () => {
		const implementation = route
			.post("/me")
			.guard(({ request }) => ({
				context: { user: request.headers.get("authorization") },
			}))
			.handler(({ context, request }) => ({
				user: context.user,
				method: request.method,
				path: new URL(request.url).pathname,
			}));
		const headers = new Headers({ authorization: "Ada" });
		const request = new Request("http://localhost/served", { headers });
		expect((await call(implementation, { request })).body).toEqual({
			user: "Ada",
			method: "GET",
			path: "/served",
		});
		expect((await call(implementation, { request: { headers } })).body).toEqual(
			{ user: "Ada", method: "POST", path: "/me" },
		);
		expect(
			(
				await call(implementation, {
					request,
					headers: { authorization: "Eve" },
				})
			).body,
		).toEqual({ user: "Eve", method: "GET", path: "/served" });
		expect((await call(implementation)).body).toEqual({
			user: null,
			method: "POST",
			path: "/me",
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
