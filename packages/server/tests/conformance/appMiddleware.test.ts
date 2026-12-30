import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";
import {
	defineAppMiddleware,
	respond,
	route,
	routeError,
	sse,
	type,
} from "@better-rest/server";
import { invalid, runtimes } from "./runtimes.ts";

const RateLimited = routeError("RATE_LIMITED", { status: 429 });

const change = defineAppMiddleware(async ({ next }) => {
	const response = await next();
	return { ...response, headers: { ...response.headers, "x-app": "1" } };
});

describe.each(runtimes)("$name app middleware", ({ serve }) => {
	const routes = {
		ok: route.get("/ok").handler(() => ({ ok: true })),
		text: route
			.get("/text")
			.handler(() =>
				respond("hello", { headers: { "content-type": "text/plain" } }),
			),
		empty: route
			.get("/empty")
			.handler(() =>
				respond(undefined, { status: 204, cookies: ["a=1", "b=2"] }),
			),
		raw: route.get("/raw").handler(
			() =>
				new Response("raw", {
					status: 201,
					headers: { "content-type": "text/csv" },
				}),
		),
		redirect: route
			.get("/redirect")
			.handler(() => Response.redirect("https://example.com/")),
		events: route.get("/events").handler(async function* () {
			yield 1;
			yield 2;
		}),
		readable: route
			.get("/readable")
			.response(sse(type<number>()))
			.handler(
				() =>
					new ReadableStream<number>({
						start: (controller) => {
							controller.enqueue(1);
							controller.close();
						},
					}),
			),
		bytes: route.get("/bytes").handler(async () =>
			respond(
				(async function* () {
					yield "a";
					yield "b";
				})(),
				{ headers: { "content-type": "text/csv" } },
			),
		),
		form: route.get("/form").handler(() => {
			const body = new FormData();
			body.set("name", "Ada");
			return respond(body);
		}),
		strict: route
			.get("/strict")
			.response(type<string>(), {
				headers: type((headers: { etag: string }) => ({ etag: headers.etag })),
			})
			.handler(({ respond }) => respond("ok", { headers: { etag: "1" } })),
		thrown: route.get("/thrown").handler((): string => {
			throw new Error("boom");
		}),
		badRequest: route
			.get("/bad-request")
			.query(invalid as StandardSchemaV1<Record<string, string>>)
			.handler(() => "ok"),
		badResponse: route
			.get("/bad-response")
			.response(invalid)
			.handler(() => respond("unchecked")),
		unsendable: route.get("/unsendable").handler(() => 1n as unknown),
		badHeader: route
			.get("/bad-header")
			.handler(() => respond("ok", { headers: { "x-name": "a\nb" } })),
		noContext: route
			.$context<{ user: string }>()
			.get("/no-context")
			.handler(({ context }) => context.user),
	};
	const context = (request: { url?: string }) => {
		if (request.url!.endsWith("/no-context")) throw new Error("no database");
		return { user: "Ada" };
	};
	const statuses = {
		ok: 200,
		text: 200,
		empty: 204,
		raw: 201,
		redirect: 302,
		events: 200,
		readable: 200,
		bytes: 200,
		form: 200,
		strict: 200,
		thrown: 500,
		"bad-request": 400,
		"bad-response": 500,
		unsendable: 500,
		"bad-header": 500,
		"no-context": 500,
		missing: 404,
	};

	it("sees and changes every response, with the status that's sent", async () => {
		const seen: [string, string | undefined, number][] = [];
		const log = defineAppMiddleware(async ({ request, route, next }) => {
			const response = await next();
			const { pathname } = new URL(request.url);
			seen.push([pathname.slice(1), route?.path, response.status]);
			return {
				...response,
				headers: { ...response.headers, "x-app": "1" },
				cookies: [...response.cookies, "c=3"],
			};
		});
		await serve(
			routes,
			{ context: context as never, middleware: [log] },
			async (url) => {
				for (const [path, status] of Object.entries(statuses)) {
					const response = await fetch(`${url}/${path}`, {
						redirect: "manual",
					});
					await response.arrayBuffer();
					expect([path, response.status]).toEqual([path, status]);
					expect(response.headers.get("x-app")).toBe("1");
					expect(response.headers.getSetCookie()).toEqual(
						path === "empty" ? ["a=1", "b=2", "c=3"] : ["c=3"],
					);
				}
			},
		);
		expect(seen).toEqual(
			Object.entries(statuses).map(([path, status]) => [
				path,
				path === "missing" ? undefined : `/${path}`,
				status,
			]),
		);
	});

	it("sends bodies as without middleware, whether or not it changes the response", async () => {
		const pass = defineAppMiddleware(({ next }) => next());
		const read = async (url: string, path: string) => {
			const response = await fetch(`${url}/${path}`);
			// Bun adds a charset to some of them.
			const type = response.headers.get("content-type")!.split(";")[0];
			return path === "form"
				? (await response.formData()).get("name")
				: [type, await response.text()];
		};
		const paths = [
			"ok",
			"text",
			"raw",
			"events",
			"readable",
			"bytes",
			"form",
			"thrown",
		];
		const readAll = async (middleware: (typeof pass)[]) => {
			const bodies: unknown[] = [];
			await serve(
				routes,
				{
					context: { user: "Ada" } as never,
					sse: { initialComment: true },
					middleware,
				},
				async (url) => {
					for (const path of paths) bodies.push(await read(url, path));
				},
			);
			return bodies;
		};
		const plain = await readAll([]);
		expect(plain).toContainEqual(["text/event-stream", ": ok\n\ndata: 1\n\n"]);
		expect(await readAll([pass])).toEqual(plain);
		expect(await readAll([change, change])).toEqual(plain);
	});

	it("answers without the route, and sends its errors through the middleware before it", async () => {
		const handler = vi.fn(() => "ok");
		const seen: [number, unknown?][] = [];
		await serve(
			{ get: route.get("/").handler(handler) },
			{
				middleware: [
					async ({ next }) => {
						const response = await next();
						seen.push([
							response.status,
							response.error?.cause ?? response.error,
						]);
						return response;
					},
					change,
					async ({ request, respond, next }) => {
						const mode = request.headers.get("x-mode");
						if (mode === "limit") throw new RateLimited();
						if (mode === "answer") return respond({ cached: true });
						if (mode === "stream") {
							return respond(
								(async function* () {
									yield "own";
								})(),
							);
						}
						if (mode === "header") {
							return respond("ok", { headers: { "x-name": "a\nb" } });
						}
						if (mode === "raw") return Response.redirect("https://example.com");
						const response = await next();
						// The body can be read only once, so a second call is an error.
						if (mode === "twice") return next();
						return response;
					},
				],
				sse: { initialComment: true },
			},
			async (url) => {
				const send = (mode: string) =>
					fetch(url, { headers: { "x-mode": mode }, redirect: "manual" });
				const limited = await send("limit");
				expect(limited.status).toBe(429);
				expect(await limited.json()).toMatchObject({ code: "RATE_LIMITED" });
				expect(await (await send("answer")).json()).toEqual({ cached: true });
				expect((await send("raw")).status).toBe(302);
				expect(await (await send("stream")).text()).toBe(
					': ok\n\ndata: "own"\n\n',
				);
				expect((await send("header")).status).toBe(500);
				expect(handler).not.toHaveBeenCalled();
				expect(await (await send("pass")).json()).toBe("ok");
				expect((await send("twice")).status).toBe(500);
				expect(handler).toHaveBeenCalledTimes(2);
			},
		);
		expect(seen).toEqual([
			[429, expect.any(RateLimited)],
			[200, undefined],
			[302, undefined],
			[200, undefined],
			[500, expect.any(TypeError)],
			[200, undefined],
			[500, new Error("App middleware can call next() only once.")],
		]);
	});

	it("shares the route's context, which isn't created when nothing reads it", async () => {
		const create = vi.fn(async () => ({ user: "Ada" }));
		const seen: unknown[] = [];
		const readContext = defineAppMiddleware(async (request) => {
			const response = await request.next();
			if (request.route) seen.push(await request.context);
			return response;
		});
		await serve(
			routes,
			{ context: create as never, middleware: [readContext] },
			async (url) => {
				await fetch(`${url}/missing`);
				expect(create).not.toHaveBeenCalled();
				await fetch(`${url}/no-context`);
				expect(create).toHaveBeenCalledTimes(1);
				expect(seen).toEqual([{ user: "Ada" }]);
			},
		);
	});

	it("handles a context that fails when middleware never awaits it", async () => {
		const takesContext = defineAppMiddleware((request) => {
			void request.context;
			return request.next();
		});
		const failing = async () => {
			throw new RateLimited();
		};
		await serve(
			routes,
			{ context: failing as never, middleware: [takesContext] },
			async (url) => {
				// An unhandled rejection would fail the test run.
				expect((await fetch(`${url}/missing`)).status).toBe(404);
			},
		);
	});

	it("reads and changes the body that's sent, after validation", async () => {
		const append = defineAppMiddleware(async ({ next }) => {
			const response = await next();
			const text = await new Response(response.body).text();
			return { ...response, body: `${text}!` };
		});
		const tree = {
			json: route
				.get("/json")
				.response(type((value: { id: string }) => ({ id: value.id })))
				.handler(() => ({ id: "a", secret: "b" })),
			events: routes.events,
			raw: route
				.get("/raw")
				.handler(
					() => new Response("raw", { headers: { "content-length": "3" } }),
				),
		};
		await serve(tree, { middleware: [append] }, async (url) => {
			const read = async (path: string) =>
				(await fetch(`${url}/${path}`)).text();
			expect(await read("json")).toBe('{"id":"a"}!');
			expect(await read("events")).toBe("data: 1\n\ndata: 2\n\n!");
			expect(await read("raw")).toBe("raw!");
		});
	});

	it("answers with an error for a stream that it read and returned", async () => {
		const readsStream = defineAppMiddleware(async ({ next }) => {
			const response = await next();
			await new Response(response.body).text();
			return response;
		});
		await serve(routes, { middleware: [readsStream] }, async (url) => {
			expect((await fetch(`${url}/events`)).status).toBe(500);
		});
	});

	it("sends no body when it changes the status to one without", async () => {
		const empty = defineAppMiddleware(async ({ next }) => ({
			...(await next()),
			status: 304,
		}));
		await serve(routes, { middleware: [change, empty] }, async (url) => {
			for (const path of ["ok", "raw", "events"]) {
				const response = await fetch(`${url}/${path}`);
				expect(response.status).toBe(304);
				expect(response.headers.get("x-app")).toBe("1");
				expect(await response.text()).toBe("");
			}
		});
	});

	it("sends a content type that it changes, with the same body", async () => {
		const problem = defineAppMiddleware(async ({ next }) => {
			const response = await next();
			const headers = {
				...response.headers,
				"content-type": "application/problem+json",
			};
			return { ...response, headers };
		});
		await serve(routes, { middleware: [problem] }, async (url) => {
			const response = await fetch(`${url}/ok`);
			expect(response.headers.get("content-type")).toBe(
				"application/problem+json",
			);
			expect(await response.json()).toEqual({ ok: true });
		});
	});

	it("finds the route for another method or URL", async () => {
		const find = defineAppMiddleware(({ request, findRoute, respond }) =>
			respond([
				findRoute({ method: "PUT" })?.path,
				findRoute({ method: "GET" })?.path,
				findRoute({ url: request.url.replace("/ok", "/create") })?.path,
			]),
		);
		const create = route.post("/create").handler(() => "ok");
		await serve({ ...routes, create }, { middleware: [find] }, async (url) => {
			const response = await fetch(`${url}/ok`, { method: "POST" });
			expect(await response.json()).toEqual([null, "/ok", "/create"]);
		});
	});

	it("answers requests that match no route, such as CORS preflights", async () => {
		const preflight = defineAppMiddleware(({ request, respond, next }) =>
			request.method === "OPTIONS"
				? respond(undefined, {
						status: 204,
						headers: { "access-control-allow-origin": "*" },
					})
				: next(),
		);
		await serve(routes, { middleware: [preflight] }, async (url) => {
			// The path has a route, but not for the method.
			const response = await fetch(`${url}/ok`, { method: "OPTIONS" });
			expect(response.status).toBe(204);
			expect(response.headers.get("access-control-allow-origin")).toBe("*");
		});
	});
});
