import { route, type } from "@better-rest/server";
import * as node from "@better-rest/server/node";
import { postJson, withHttpServer } from "./runtimes.ts";

describe("node routes", () => {
	it("matches the full request target when a router strips the mount path", async () => {
		const handler = node.createCatchAllHandler({
			user: route.get("/users/:id").handler(({ params }) => params.id),
		});
		await withHttpServer(
			async (req, res) => {
				// Express keeps the full target in `originalUrl` for `app.use("/api")`.
				Object.assign(req, { originalUrl: req.url, url: req.url!.slice(4) });
				await handler(req, res, { mountPath: "/api" });
			},
			async (url) => {
				const response = await fetch(`${url}/api/users/1`);
				expect(await response.json()).toBe("1");
			},
		);
	});

	it("uses params a router such as Express set on the request", async () => {
		const [user] = node.createRouteHandlers({
			user: route
				.get("/users/:id")
				.params(type<{ id: string }>())
				.handler(({ params }) => params.id),
		});
		const attached = (params: unknown, expected: string) =>
			withHttpServer(
				(req, res) => user!.handle(Object.assign(req, { params }), res),
				async (url) => {
					const response = await fetch(`${url}/users/raw`);
					expect(await response.json()).toBe(expected);
				},
			);
		await attached({ id: "attached" }, "attached");
		// Params of another route, such as a wildcard mount, are not used.
		await attached({}, "raw");
		await attached(undefined, "raw");
	});

	it("settles when the client left before the body is read", async () => {
		const [create] = node.createRouteHandlers({
			create: route
				.post("/")
				.body(type<unknown>())
				.handler(() => "ok"),
		});
		let handled: Promise<void> | undefined;
		await withHttpServer(
			(req, res) => {
				handled = new Promise((resolve) =>
					req.destroy().once("close", resolve),
				).then(() => create!.handle(req, res));
			},
			(url) => expect(postJson(url, {})).rejects.toThrow(),
		);
		await handled;
	});
});
