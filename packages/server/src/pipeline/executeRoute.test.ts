import { noBody, routeError, sse, type } from "@better-rest/core";
import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";
import { route } from "../builder/routeBuilder.ts";
import type { RuntimeImplementationTree } from "../routing/match.ts";
import { createApp, type CreateAppOptions } from "../app/createApp.ts";
import { respond } from "./respond.ts";
import { sseEvent } from "./sse.ts";

const rejected: StandardSchemaV1<unknown, Record<string, string>> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate: () => ({ issues: [{ message: "invalid" }] }),
	},
};

const send = (
	implementation: RuntimeImplementationTree,
	init?: RequestInit,
	options?: CreateAppOptions<[], object>,
) =>
	createApp({ route: implementation }, options as never).fetch(
		new Request("http://localhost/", init),
	);

describe("route pipeline", () => {
	it("passes the host context and injected values to middleware and the handler", async () => {
		const implementation = route
			.$context<{ count: number }>()
			.use(({ context, next }) =>
				next({ context: { count: context.count + 1, step: "outer" } }),
			)
			.get("/")
			.use(({ context, next }) =>
				next({ context: { count: context.count + 1 } }),
			)
			.handler(({ context }) => context);
		const response = await send(implementation, undefined, {
			context: { count: 0 },
		});
		expect(await response.json()).toEqual({ count: 2, step: "outer" });
	});

	it("runs middleware before validation first, wherever the schemas are, and validates once", async () => {
		const calls: string[] = [];
		const validate = vi.fn((value: { page: string }) => {
			calls.push("validate");
			return value;
		});
		const implementation = route
			.get("/")
			.query(type(validate))
			.useBeforeValidation(async ({ next, ...rest }) => {
				calls.push("before");
				expect(rest).not.toHaveProperty("query");
				await next({ context: { step: 1 } });
				return next({ context: { step: 2 } });
			})
			.use(({ context, query, next }) => {
				calls.push(`use ${context.step} ${query.page}`);
				return next();
			})
			.handler(({ context }) => context.step);
		const response = await createApp({ route: implementation }).fetch(
			new Request("http://localhost/?page=1"),
		);
		expect(await response.json()).toBe(2);
		expect(calls).toEqual(["before", "validate", "use 1 1", "use 2 1"]);
	});

	it("rejects in middleware before validation without reading the body", async () => {
		const implementation = route
			.post("/")
			.body(rejected)
			.error("UNAUTHORIZED", { status: 401 })
			.useBeforeValidation(({ errors }) => {
				throw errors.UNAUTHORIZED();
			})
			.handler(() => "ok");
		const request = new Request("http://localhost/", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		const response = await createApp({ route: implementation }).fetch(request);
		expect(response.status).toBe(401);
		expect(request.bodyUsed).toBe(false);
	});

	it("passes validation errors to middleware before validation", async () => {
		const implementation = route
			.post("/")
			.body(rejected)
			.error("INVALID", { status: 422 })
			.useBeforeValidation(async ({ errors, next }) => {
				try {
					return await next();
				} catch (cause) {
					throw errors.INVALID({ cause });
				}
			})
			.handler(() => "ok");
		expect((await send(implementation, { method: "POST" })).status).toBe(422);
	});

	it("collects query arrays with or without brackets when the schema's JSON Schema has them", async () => {
		type QueryInput = { tags: string[]; ids: string[]; page: string };
		const query: StandardSchemaV1<QueryInput> = {
			"~standard": {
				...type<QueryInput>()["~standard"],
				jsonSchema: {
					input: () => ({
						type: "object",
						properties: {
							tags: { type: "array", items: { type: "string" } },
							ids: { $ref: "#/$defs/Ids" },
							page: { type: "string" },
						},
						$defs: { Ids: { type: "array", items: { type: "string" } } },
					}),
					output: () => ({}),
				},
			} as StandardSchemaV1.Props<QueryInput>,
		};
		const implementation = route
			.get("/")
			.query(query)
			.handler(({ query }) => query);
		const app = createApp({ route: implementation });
		const queryOf = async (search: string) =>
			(await app.fetch(new Request(`http://localhost/${search}`))).json();
		expect(await queryOf("?tags=a&tags[]=b&page=1&page=2")).toEqual({
			tags: ["a", "b"],
			page: "2",
		});
		expect(await queryOf("?tags=a&ids=1")).toEqual({ tags: ["a"], ids: ["1"] });
	});

	it("keeps the fields only type() declares when it is stacked with a schema", async () => {
		const page: StandardSchemaV1<{ page: string }, { page: number }> = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: (value) => ({
					value: { page: Number((value as { page: string }).page) },
				}),
			},
		};
		const implementation = route
			.query(type<{ tag: string }>())
			.get("/")
			.query(page)
			.handler(({ query }) => query);
		const response = await createApp({ route: implementation }).fetch(
			new Request("http://localhost/?tag=a&page=2"),
		);
		expect(await response.json()).toEqual({ tag: "a", page: 2 });
	});

	it("sends the output of an error's data schema, and an internal error for invalid data", async () => {
		const Gone = routeError("GONE", {
			status: 410,
			data: type((id: number) => ({ id: String(id) })),
		});
		const valid = route
			.get("/")
			.error(Gone)
			.handler(({ errors }): string => {
				throw errors.GONE({ data: 1 });
			});
		const response = await send(valid);
		expect(response.status).toBe(410);
		expect(await response.json()).toMatchObject({ data: { id: "1" } });

		const Invalid = routeError("INVALID", { status: 410, data: rejected });
		const invalid = route
			.get("/")
			.error(Invalid)
			.handler(({ errors }): string => {
				throw errors.INVALID({ data: 1 });
			});
		const failed = await send(invalid);
		expect(failed.status).toBe(500);
		expect(await failed.json()).toMatchObject({
			code: "INTERNAL_SERVER_ERROR",
		});
	});

	it("rejects invalid requests without invoking the handler", async () => {
		const handler = vi.fn(() => "ok");
		const response = await send(
			route.post("/").body(rejected).handler(handler),
			{
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			},
		);
		expect(response.status).toBe(400);
		expect(handler).not.toHaveBeenCalled();
	});

	it("decodes request bodies with the content type the headers declare", async () => {
		const seen = vi.fn();
		const declared = route
			.post("/")
			.headers(
				type(
					(headers: { "content-type": "text/plain" | "application/json" }) =>
						headers,
				),
			)
			.body(
				type((value: string | { name: string }) =>
					typeof value === "string" ? value.toUpperCase() : value.name,
				),
			)
			.handler(({ headers, body }) => {
				seen(headers["content-type"], body);
			});
		// Headers schemas see the media type without its parameters.
		await send(declared, {
			method: "POST",
			headers: { "content-type": "text/plain; charset=utf-8" },
			body: "ada",
		});
		await send(declared, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: '{"name":"Grace"}',
		});
		expect(seen.mock.calls).toEqual([
			["text/plain", "ADA"],
			["application/json", "Grace"],
		]);
	});

	it("sends transformed defined bodies and headers unless response validation is disabled, and headers without a schema as they are", async () => {
		const implementation = route
			.get("/")
			.response(
				type((value: string) => Number(value)),
				{
					headers: type((value: { count: number }) => ({
						count: value.count + 1,
					})),
				},
			)
			.handler(() =>
				respond("2", { headers: { count: 2, "x-undeclared": "1" } }),
			);
		for (const [disableResponseValidation, body, count] of [
			[false, 2, "3"],
			[true, "2", "2"],
		] as const) {
			const response = await send(implementation, undefined, {
				disableResponseValidation,
			});
			expect(response.headers.get("count")).toBe(count);
			expect(await response.json()).toBe(body);
		}
		// Headers the schema leaves out are sent too, such as those of middleware.
		expect((await send(implementation)).headers.get("x-undeclared")).toBe("1");

		// Without a headers schema, the handler's and middleware's headers are sent.
		const withoutSchema = route
			.use(async ({ next }) => {
				const response = await next();
				return { ...response, headers: { ...response.headers, "x-mw": "1" } };
			})
			.get("/")
			.response(type<Blob>())
			.handler(({ respond }) =>
				respond(new Blob(["%PDF"]), {
					headers: { "content-type": "application/pdf" },
				}),
			);
		const response = await send(withoutSchema);
		expect(response.headers.get("content-type")).toBe("application/pdf");
		expect(response.headers.get("x-mw")).toBe("1");
	});

	it("validates plain bodies and respond() results of defined responses", async () => {
		const schema = type((value: string) => value.toUpperCase());
		for (const [implementation, status] of [
			[
				route
					.get("/")
					.response(schema)
					.handler(() => "hello"),
				200,
			],
			[
				route
					.get("/")
					.response(schema, { status: 201 })
					.handler(() => "hello"),
				201,
			],
			[
				route
					.get("/")
					.response(type<number>(), { status: 201 })
					.response(schema)
					.handler(() => "hello"),
				200,
			],
		] as const) {
			const response = await send(implementation);
			expect(response.status).toBe(status);
			expect(await response.json()).toBe("HELLO");
		}
	});

	it("sends a defined headers validation failure as an internal server error", async () => {
		const implementation = route
			.get("/")
			.response(type<string>(), { headers: rejected })
			.handler(() => respond("ok", { headers: {} }));
		expect((await send(implementation)).status).toBe(500);
	});

	it("passes respond to middleware to end the chain", async () => {
		const implementation = route
			.get("/")
			.headers(type<{ "if-none-match"?: string }>())
			.response(type<string>())
			.response(noBody())
			.use(async ({ headers, respond, next }) =>
				headers["if-none-match"] === "v1"
					? respond(undefined, { status: 204 })
					: next(),
			)
			.handler(({ respond }) => respond("fresh"));
		const cached = await send(implementation, {
			headers: { "if-none-match": "v1" },
		});
		expect(cached.status).toBe(204);
		expect(await cached.text()).toBe("");
		const fresh = await send(implementation);
		expect(await fresh.json()).toBe("fresh");
	});

	it("validates defined stream items as they are sent", async () => {
		const implementation = route
			.get("/")
			.response(sse(type((value: string) => Number(value))))
			.handler(() =>
				respond(
					(async function* () {
						yield "2";
					})(),
				),
			);
		for (const [disableResponseValidation, frame] of [
			[false, "data: 2\n\n"],
			[true, 'data: "2"\n\n'],
		] as const) {
			const response = await send(implementation, undefined, {
				disableResponseValidation,
			});
			expect(await response.text()).toBe(frame);
		}
	});

	it("sends inferred streams as SSE with their status and headers", async () => {
		const response = await send(
			route.get("/").handler(() =>
				respond(
					(async function* () {
						yield sseEvent(1, { id: "one" });
					})(),
					{ status: 201, headers: { count: 1 } },
				),
			),
		);
		expect(response.status).toBe(201);
		expect(response.headers.get("count")).toBe("1");
		expect(response.headers.get("content-type")).toMatch(/^text\/event-stream/);
		expect(await response.text()).toBe("id: one\ndata: 1\n\n");
	});

	it("sends streams with cache-control: no-cache unless the handler sets it", async () => {
		const stream = async function* () {
			yield 1;
		};
		const byDefault = await send(route.get("/").handler(stream));
		expect(byDefault.headers.get("cache-control")).toBe("no-cache");
		const overridden = await send(
			route
				.get("/")
				.handler(() =>
					respond(stream(), { headers: { "cache-control": "no-store" } }),
				),
		);
		expect(overridden.headers.get("cache-control")).toBe("no-store");
	});

	it("sends a keepalive comment after the stream is idle", async () => {
		vi.useFakeTimers();
		try {
			let resolve!: (value: number) => void;
			const next = new Promise<number>((settle) => {
				resolve = settle;
			});
			const response = await send(
				route.get("/").handler(async function* () {
					yield await next;
				}),
				undefined,
				{ sse: { keepAlive: 1_000 } },
			);
			const reader = response
				.body!.pipeThrough(new TextDecoderStream())
				.getReader();
			const first = reader.read();
			await vi.advanceTimersByTimeAsync(1_000);
			expect((await first).value).toBe(": keepalive\n\n");
			resolve(1);
			expect((await reader.read()).value).toBe("data: 1\n\n");
		} finally {
			vi.useRealTimers();
		}
	});

	it("sends an initial comment unless the response overrides it", async () => {
		const stream = async function* () {
			yield 1;
		};
		const options = { sse: { initialComment: true } };
		const byDefault = await send(
			route.get("/").handler(stream),
			undefined,
			options,
		);
		expect(await byDefault.text()).toBe(": ok\n\ndata: 1\n\n");
		const overridden = await send(
			route
				.get("/")
				.handler(() => respond(stream(), { sse: { initialComment: false } })),
			undefined,
			options,
		);
		expect(await overridden.text()).toBe("data: 1\n\n");
	});

	it.each([
		route.get("/").handler(() => undefined),
		route
			.get("/")
			.response(type((input: string | undefined) => input))
			.handler(() => undefined),
	])("sends an undefined result without a body", async (implementation) => {
		const response = await send(implementation);
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("");
	});

	it.each(["hello", { status: 204 }])(
		"sends other inferred results as JSON, such as %j",
		async (value) => {
			const response = await send(route.get("/").handler(() => value));
			expect(await response.json()).toEqual(value);
		},
	);

	it("sends inferred 2xx statuses with their headers", async () => {
		const response = await send(
			route.get("/").handler(() =>
				respond("hello", {
					status: 299,
					headers: { "content-type": "text/plain", count: 2 },
				}),
			),
		);
		expect(response.status).toBe(299);
		expect(response.headers.get("count")).toBe("2");
		expect(await response.text()).toBe("hello");
	});

	it.each([199, 300])(
		"rejects the inferred status %s outside 2xx",
		async (status) => {
			const response = await send(
				route.get("/").handler(() => respond(undefined, { status })),
			);
			expect(response.status).toBe(500);
		},
	);

	it("sends JSON types as JSON and rejects other types a value can't be sent as", async () => {
		const sendAs = (contentType: string) => {
			const headers = { "content-type": contentType };
			return send(
				route
					.get("/")
					.handler(() => respond({ title: "Missing" }, { headers })),
			);
		};
		const problem = await sendAs("application/problem+json");
		expect(problem.headers.get("content-type")).toBe(
			"application/problem+json",
		);
		expect(await problem.json()).toEqual({ title: "Missing" });
		expect((await sendAs("text/csv")).status).toBe(500);
	});
});
