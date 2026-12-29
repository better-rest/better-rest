import { createClient } from "../client/createClient.ts";
import { type } from "../standard-schema/type.ts";
import { contractFromJson, extractContract } from "./extract.ts";
import { form } from "./form.ts";
import { route } from "./routeBuilder.ts";

const user = type<{ name: string }>();

const routes = {
	users: {
		create: route
			.body(form(user))
			.response(user)
			.error("NAME_TAKEN", { status: 409, data: type<{ name: string }>() }),
	},
};

describe("extractContract", () => {
	it("keeps only what sending a request needs", () => {
		expect(extractContract(routes)).toEqual({
			users: {
				create: {
					"~betterrest": { method: "POST", path: "/users/create", form: true },
				},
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
		expect(() => contractFromJson({ health: "/health" })).toThrow(TypeError);
	});

	it("creates a client", async () => {
		const fetch = vi.fn(async (_request: Request) =>
			Response.json(
				{ code: "NAME_TAKEN", message: "Taken", data: { name: "Ada" } },
				{ status: 409 },
			),
		);
		const json = JSON.parse(JSON.stringify(extractContract(routes)));
		const client = createClient(contractFromJson<typeof routes>(json), {
			origin: "https://example.test",
			fetch,
		});
		await expect(
			client.users.create({ body: { name: "Ada" } }),
		).rejects.toMatchObject({
			code: "NAME_TAKEN",
			status: 409,
			data: { name: "Ada" },
		});
		expect(fetch.mock.calls[0]![0]).toMatchObject({
			method: "POST",
			url: "https://example.test/users/create",
		});
	});
});
