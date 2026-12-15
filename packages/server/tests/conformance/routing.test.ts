import { respond, route, type } from "@better-rest/server";
import { postJson, runtimes } from "./runtimes.ts";

describe.each(runtimes)("$name routing conformance", ({ serve }) => {
	it("serves params, body, headers and the request signal under a mount path", async () => {
		const routes = {
			create: route
				.post("/users/:id")
				.params(type<{ id: string }>())
				.body(type<{ name: string }>())
				.handler(({ params, body, signal }) => {
					expect(signal).toBeInstanceOf(AbortSignal);
					return respond(
						{ id: params.id, name: body.name },
						{ status: 201, headers: { "x-route": "create", "x-count": 1 } },
					);
				}),
		};
		await serve(
			routes,
			{ handleOptions: { mountPath: "/api" } },
			async (url) => {
				const response = await postJson(`${url}/api/users/42`, {
					name: "Ada",
				});
				expect(response.status).toBe(201);
				expect(response.headers.get("x-route")).toBe("create");
				expect(response.headers.get("x-count")).toBe("1");
				expect(await response.json()).toEqual({ id: "42", name: "Ada" });
			},
		);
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

	it("leaves unmatched requests to the host", async () => {
		const routes = {
			current: route.get("/current").handler(() => ({ name: "Ada" })),
		};
		await serve(
			routes,
			{ handleOptions: { mountPath: "/api" } },
			async (url) => {
				for (const path of ["/current", "/api/missing"]) {
					const response = await fetch(`${url}${path}`);
					expect(response.status).toBe(404);
					expect(await response.text()).toBe("unmatched");
				}
			},
		);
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

	it("uses parsed params instead of reading the request URL", async () => {
		const routes = {
			user: route
				.get("/users/:id")
				.params(type<{ id: string }>())
				.handler(({ params }) => params.id),
		};
		await serve(
			routes,
			{ handleOptions: { params: { id: "parsed" } } },
			async (url) => {
				const response = await fetch(`${url}/users/raw`);
				expect(await response.json()).toBe("parsed");
			},
		);
	});
});
