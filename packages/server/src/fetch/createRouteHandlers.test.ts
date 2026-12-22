import { type } from "@better-rest/core";
import { route } from "../builder/routeBuilder.ts";
import {
	createRouteHandlers,
	createCatchAllHandler,
} from "./createRouteHandlers.ts";

describe("createRouteHandlers", () => {
	it("orders static segments before params for routers that match in order", () => {
		const paths = [
			"/:group/:id/edit",
			"/users/:id/edit",
			"/users/me/:action",
			"/users/me/edit",
		] as const;
		const tree = Object.fromEntries(
			paths.map((path) => [path, route.get(path).handler(() => path)]),
		);
		expect(createRouteHandlers(tree).map(({ path }) => path)).toEqual(
			[...paths].reverse(),
		);
	});
});

describe("createCatchAllHandler", () => {
	it("rejects routes with the same method and path, whatever their param names", () => {
		const get = route.get("/posts/:id").handler(() => "get");
		const find = route.get("/posts/:slug").handler(() => "find");
		expect(() => createRouteHandlers({ get, find })).toThrow();
	});

	it.each(["/files/*", "/posts/:id?", "/café"] as const)(
		"rejects the unsupported path %s",
		(path) => {
			const file = route.get(path).handler(() => "file");
			expect(() => createRouteHandlers({ file })).toThrow();
		},
	);

	it("passes its decoded matched params instead of params attached by another router", async () => {
		const handler = createCatchAllHandler({
			user: route
				.get("/users/:id")
				.params(type<{ id: string }>())
				.handler(({ params }) => params.id),
		});
		// A router that mounted the catch-all at `/:id/*` attached its own params.
		const request = Object.assign(new Request("http://localhost/users/a%20b"), {
			params: { id: "mount" },
		});
		const result = await handler(request);
		expect(await result.response?.json()).toBe("a b");
	});
});
