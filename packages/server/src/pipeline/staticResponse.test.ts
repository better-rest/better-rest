import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";
import { route } from "../builder/routeBuilder.ts";
import { createApp } from "../app/createApp.ts";

const schema = (
	validate: StandardSchemaV1["~standard"]["validate"],
): StandardSchemaV1 => ({
	"~standard": { version: 1, vendor: "test", validate },
});

describe("static routes", () => {
	it("throws invalid and async responses when the routes are compiled", () => {
		const invalid = route
			.get("/invalid")
			.response(schema(() => ({ issues: [{ message: "invalid" }] })))
			.static({ id: 1 });
		expect(() => createApp({ invalid })).toThrow();
		const async = route
			.get("/async")
			.response(schema(async (value) => ({ value })))
			.static({ id: 1 });
		expect(() => createApp({ async })).toThrow();
	});
});
