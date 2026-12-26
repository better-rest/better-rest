import { createClient, respond, route, type } from "@better-rest/server";
import { postJson, runtimes } from "./runtimes.ts";

describe.each(runtimes)("$name routing conformance", ({ serve }) => {
	it("serves params, body and headers under a mount path", async () => {
		const routes = {
			create: route
				.post("/users/:id")
				.params(type<{ id: string }>())
				.body(type<{ name: string }>())
				.handler(({ params, body }) => {
					return respond(
						{ id: params.id, name: body.name },
						{ status: 201, headers: { "x-route": "create", "x-count": 1 } },
					);
				}),
		};
		await serve(routes, { mountPath: "/api" }, async (url) => {
			const response = await postJson(`${url}/api/users/42`, {
				name: "Ada",
			});
			expect(response.status).toBe(201);
			expect(response.headers.get("x-route")).toBe("create");
			expect(response.headers.get("x-count")).toBe("1");
			expect(await response.json()).toEqual({ id: "42", name: "Ada" });
		});
	});

	it("answers preflights with an OPTIONS wildcard, and HEAD with its own route", async () => {
		const allow = { "access-control-allow-origin": "*" };
		const cors = route.middleware(async ({ next }) => {
			const response = await next();
			return { ...response, headers: { ...response.headers, ...allow } };
		});
		const base = route.useBeforeValidation(cors);
		const headers = type<{ etag: string }>();
		const routes = {
			preflight: base
				.options("/*")
				.handler(() => respond(undefined, { status: 204 })),
			get: base
				.get("/posts/:id")
				.response(type<string>(), { headers })
				.handler(({ params, respond }) =>
					respond(params.id, { headers: { etag: "get" } }),
				),
			head: base
				.head("/posts/:id")
				.handler(() => respond(undefined, { headers: { etag: "head" } })),
			missing: base.get("/*").handler(() => "missing"),
		};
		await serve(routes, { mountPath: "/api" }, async (url) => {
			for (const path of ["/posts/1", "/other/path"]) {
				const preflight = await fetch(`${url}/api${path}`, {
					method: "OPTIONS",
				});
				expect(preflight.status).toBe(204);
				expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
			}
			const get = await fetch(`${url}/api/posts/1`);
			expect(await get.json()).toBe("1");
			expect(get.headers.get("access-control-allow-origin")).toBe("*");
			const head = await fetch(`${url}/api/posts/1`, { method: "HEAD" });
			expect(head.headers.get("etag")).toBe("head");
			expect(await (await fetch(`${url}/api/posts/1/more`)).json()).toBe(
				"missing",
			);
			expect((await fetch(`${url}/other`)).status).toBe(404);
		});
	});

	it("passes what a wildcard matches as a param, which clients fill in", async () => {
		const routes = {
			file: route.get("/:owner/files/*").handler(({ params }) => params),
		};
		await serve(routes, { mountPath: "/api" }, async (url) => {
			const client = createClient(routes, { origin: url, mountPath: "/api" });
			for (const path of ["a.txt", "2024/a b/ä?.txt", ""]) {
				const params = { owner: "ada", "*": path };
				const { body } = await client.file({ params });
				expectTypeOf(body).toEqualTypeOf<{ owner: string; "*": string }>();
				expect(body).toEqual(params);
			}
			const params = { owner: "ada", "*": "a/../../secret" };
			await expect(client.file({ params })).rejects.toThrow(TypeError);
		});
	});

	it("passes params of dynamic path segments without a params schema as strings", async () => {
		const routes = {
			post: route.get("/users/:id/posts/:slug").handler(({ params }) => params),
		};
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/users/1/posts/a%20b`);
			expect(await response.json()).toEqual({ id: "1", slug: "a b" });
		});
	});

	it("serves prefixed tree-derived routes with params from the prefix", async () => {
		const routes = {
			posts: route
				.prefix("/tenants/:tenant")
				.get()
				.handler(({ params }) => params),
		};
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/tenants/acme/posts`);
			expect(await response.json()).toEqual({ tenant: "acme" });
		});
	});

	it("serves routes without a path at their tree keys", async () => {
		const routes = {
			users: {
				create: route
					.body(type<{ name: string }>())
					.handler(({ body }) => ({ created: body.name })),
				current: route.get().handler(() => ({ name: "Ada" })),
			},
		};
		await serve(routes, {}, async (url) => {
			const created = await postJson(`${url}/users/create`, {
				name: "Ada",
			});
			expect(await created.json()).toEqual({ created: "Ada" });
			const current = await fetch(`${url}/users/current`);
			expect(await current.json()).toEqual({ name: "Ada" });
		});
	});
});
