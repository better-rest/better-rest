import { type } from "../standard-schema/type.ts";
import { extractContract } from "./extract.ts";
import { noBody } from "./noBody.ts";
import { RouteBuilder, contractRoute } from "./routeBuilder.ts";
import { routeError } from "./routeError.ts";
import { sse } from "./sse.ts";

const schema = type<{ name: string }>();

describe("routeBuilder", () => {
	it("reuses partial routes without sharing later definitions", () => {
		const base = contractRoute.body(schema);
		const first = base.response(schema);
		const second = base.response(schema, { status: 201 });
		const statuses = (builder: { "~betterrest": { responses: object } }) =>
			Object.keys(builder["~betterrest"].responses);
		expect(statuses(base)).toEqual([]);
		expect(statuses(first)).toEqual(["200"]);
		expect(statuses(second)).toEqual(["201"]);
	});

	// Literal statuses are a type error, so only a status typed `number` gets here.
	it("rejects duplicate response statuses across stream and body responses", () => {
		const status: number = 200;
		expect(() =>
			new RouteBuilder().response(schema).response(sse(schema), { status }),
		).toThrow();
	});

	it.each([199, 300])(
		"rejects the response status %s outside 2xx",
		(status) => {
			expect(() => new RouteBuilder().response(noBody(), { status })).toThrow();
		},
	);

	it("rejects a body for a 204 response", () => {
		const status: number = 204;
		expect(() => new RouteBuilder().response(schema, { status })).toThrow();
	});

	it("defines errors by definition or inline and rejects conflicting codes", () => {
		const Unauthorized = routeError("UNAUTHORIZED", { status: 401 });
		const authed = contractRoute.error(Unauthorized);
		const value = authed.error(Unauthorized).error("INVALID", { data: schema });
		const { errors } = value["~betterrest"];
		expect(errors.UNAUTHORIZED.status).toBe(401);
		expect(errors.INVALID.status).toBe(400);
		expect(authed["~betterrest"].errors).not.toHaveProperty("INVALID");
		expect(() => authed.error("UNAUTHORIZED")).toThrow();
	});

	it("prepends prefixes in order to method paths and tree-derived paths", () => {
		const api = contractRoute.prefix("/api").prefix("/v1");
		const contract = extractContract({
			posts: api.get("/posts"),
			root: api.get("/"),
			list: api.get(),
		});
		expect(contract.posts["~betterrest"].path).toBe("/api/v1/posts");
		expect(contract.root["~betterrest"].path).toBe("/api/v1");
		expect(contract.list["~betterrest"].path).toBe("/api/v1/list");
	});
});
