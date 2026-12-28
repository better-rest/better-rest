import { contractRoute } from "../contract/routeBuilder.ts";
import { noBody } from "../contract/noBody.ts";
import { type } from "../standard-schema/type.ts";
import { createOpenApiDocument } from "./document.ts";

describe("document", () => {
	it("copies document fields and defaults the required ones", () => {
		const options = {
			openapi: "3.0.3" as const,
			info: { title: "Users", version: "1" },
			servers: [{ url: "https://example.test" }],
			"x-logo": { url: "https://example.test/logo.png" },
		};
		expect(createOpenApiDocument({}, options)).toEqual({
			...options,
			paths: {},
		});
		expect(createOpenApiDocument({})).toEqual({
			openapi: "3.2.1",
			info: { title: "API", version: "0.0.0" },
			paths: {},
		});
	});
	it("rejects OpenAPI versions other than 3.0, 3.1 and 3.2", () => {
		// @ts-expect-error Version 2.0 describes operations differently.
		createOpenApiDocument({}, { openapi: "2.0" });
	});
	it("documents routes without defined responses with a default placeholder", () => {
		const inferred = {
			"~betterrest": {
				...contractRoute.get("/").response(noBody())["~betterrest"],
				responses: {},
			},
		};
		const document = createOpenApiDocument(
			{ inferred },
			{ info: { title: "Users", version: "1" } },
		);
		expect(document.paths["/"]?.get?.responses).toEqual({
			default: {
				description: expect.any(String),
			},
		});
	});
	it("normalizes explicit paths and derives paths from nested contract keys", () => {
		const contract = {
			users: {
				get: contractRoute.get("/users/:id").response(type<string>()),
				remove: contractRoute.delete("/users/:id").response(noBody()),
				create: contractRoute.body(type<string>()).response(type<string>()),
			},
		};
		const document = createOpenApiDocument(contract, {
			info: { title: "Users", version: "1" },
		});
		expect(Object.keys(document.paths).sort()).toEqual([
			"/users/create",
			"/users/{id}",
		]);
		expect(Object.keys(document.paths["/users/{id}"]!).sort()).toEqual([
			"delete",
			"get",
		]);
	});
});
