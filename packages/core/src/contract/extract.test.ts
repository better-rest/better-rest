import { createClient } from "../client/createClient.ts";
import { type } from "../standard-schema/type.ts";
import { contractFromJson, extractContract } from "./extract.ts";
import { route } from "./routeBuilder.ts";

const user = type<{ name: string }>();

const routes = {
	users: {
		get: route
			.$meta<{ auth: "required" }>()
			.get("/users/:id")
			.params(type<{ id: string }>())
			.meta({ auth: "required" })
			.response(user)
			.error("USER_NOT_FOUND", { status: 404, data: type<{ id: string }>() }),
		create: route
			.body(user)
			.openAPI({ summary: "Create user" })
			.response(user, { status: 201 }),
	},
};

describe("extractContract", () => {
	it("keeps only methods and resolved paths", () => {
		expect(extractContract(routes)).toEqual({
			users: {
				get: {
					"~betterrest": {
						method: "GET",
						path: "/users/:id",
					},
				},
				create: {
					"~betterrest": {
						method: "POST",
						path: "/users/create",
					},
				},
			},
		});
		expect(
			extractContract({ remove: route.delete("/").response({ status: 204 }) }),
		).toEqual({
			remove: {
				"~betterrest": { method: "DELETE", path: "/" },
			},
		});
	});

	it("leaves out handlers and survives JSON serialization", () => {
		const withHandler = {
			"~betterrest": {
				...route.get("/health")["~betterrest"],
				handler: () => "ok",
			},
		};
		const contract = extractContract({ health: withHandler });
		expect(contractFromJson(JSON.parse(JSON.stringify(contract)))).toEqual({
			health: {
				"~betterrest": { method: "GET", path: "/health" },
			},
		});
		for (const json of [
			null,
			[],
			{ health: "/health" },
			{ health: { "~betterrest": {} } },
		]) {
			expect(() => contractFromJson(json)).toThrow(TypeError);
		}
	});

	it("creates a client", async () => {
		const fetch = vi.fn(async (_request: Request) =>
			Response.json(
				{ code: "USER_NOT_FOUND", message: "Missing", data: { id: "1" } },
				{ status: 404 },
			),
		);
		const json = JSON.parse(JSON.stringify(extractContract(routes)));
		const client = createClient(contractFromJson<typeof routes>(json), {
			origin: "https://example.test",
			fetch,
		});
		await expect(
			client.users.get({ params: { id: "1" } }),
		).rejects.toMatchObject({
			code: "USER_NOT_FOUND",
			status: 404,
			data: { id: "1" },
		});
		expect(fetch.mock.calls[0]![0]).toMatchObject({
			method: "GET",
			url: "https://example.test/users/1",
		});
	});

	it("resolves prefixed tree-derived paths", () => {
		const api = route.prefix("/api");
		expect(
			extractContract({ posts: { list: api.get() } }).posts.list["~betterrest"],
		).toEqual({ method: "GET", path: "/api/posts/list" });
	});
});
