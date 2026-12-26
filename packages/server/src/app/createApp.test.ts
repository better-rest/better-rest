import { type } from "@better-rest/core";
import { route } from "../builder/routeBuilder.ts";
import { createApp } from "./createApp.ts";

// Behavior over HTTP is covered by the conformance tests.

// Entries of routes completed with `.static()` are `Response` values instead.
const handlerOf = (entry: unknown) =>
	entry as (request: Request, ...args: unknown[]) => Promise<Response>;

const routes = {
	root: route.get("/").handler(() => "root"),
	posts: {
		get: route
			.get("/posts/:id")
			.params(type<{ id: string }>())
			.handler(({ params }) => params.id),
		update: route.patch("/posts/:id").handler(({ params }) => params.id),
		fail: route.get("/fail").handler((): string => {
			throw new Error("boom");
		}),
	},
};

const user = route
	.$context<{ user: string }>()
	.get("/user")
	.handler(({ context }) => context.user);

describe("createApp", () => {
	it("lists routes in Bun's routes format with colon params", async () => {
		const app = createApp(routes, { mountPath: "/api" });
		expect(
			Object.fromEntries(
				Object.entries(app.routes).map(([path, methods]) => [
					path,
					Object.keys(methods),
				]),
			),
		).toEqual({
			"/api": ["GET"],
			"/api/posts/:id": ["GET", "PATCH"],
			"/api/fail": ["GET"],
		});

		// Bun's router attaches the decoded params to the request.
		const request = Object.assign(
			new Request("http://localhost/api/posts/a%2Fb"),
			{ params: { id: "a/b" } },
		);
		const response = await handlerOf(app.routes["/api/posts/:id"]!.GET)(
			request,
		);
		expect(await response.json()).toBe("a/b");
	});

	it("sends errors the routes do not handle from Bun's routes as internal server errors", async () => {
		const app = createApp(routes);
		const response = await handlerOf(app.routes["/fail"]!.GET)(
			new Request("http://localhost/fail"),
		);
		expect(response.status).toBe(500);
		expect(await response.json()).toMatchObject({
			code: "INTERNAL_SERVER_ERROR",
		});
	});

	it("passes the runtime arguments after the request to the context function", async () => {
		const app = createApp(
			{ user },
			{ context: (_request, env: { user: string }) => ({ user: env.user }) },
		);
		const request = () => new Request("http://localhost/user");
		const fromFetch = await app.fetch(request(), { user: "fetch" });
		expect(await fromFetch.json()).toBe("fetch");
		const fromRoutes = await handlerOf(app.routes["/user"]!.GET)(request(), {
			user: "routes",
		});
		expect(await fromRoutes.json()).toBe("routes");
	});

	it("matches the URL instead of using params another router attached", async () => {
		// A router that mounted the app at `/:id/*` attached its own params.
		const request = Object.assign(new Request("http://localhost/posts/a%20b"), {
			params: { id: "mount" },
		});
		const response = await createApp(routes).fetch(request);
		expect(await response.json()).toBe("a b");
	});

	it("rejects routes with the same method and path, whatever their param names", () => {
		const get = route.get("/posts/:id").handler(() => "get");
		const find = route.get("/posts/:slug").handler(() => "find");
		expect(() => createApp({ get, find })).toThrow();
	});

	it.each(["/files/*/raw", "/posts/:id?", "/café"] as const)(
		"rejects the unsupported path %s",
		(path) => {
			const file = route.get(path).handler(() => "file");
			expect(() => createApp({ file })).toThrow();
		},
	);
});
