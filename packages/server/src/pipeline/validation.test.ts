import { route } from "@better-rest/core";
import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";
import {
	parseQuery,
	validateRequestSegments,
	validateResponseStreamChunks,
} from "./validation.ts";
import { sseEvent } from "./sse.ts";

const schema = <T>(
	validate: StandardSchemaV1<unknown, T>["~standard"]["validate"],
): StandardSchemaV1<unknown, T> => ({
	"~standard": { version: 1, vendor: "test", validate },
});

describe("validation", () => {
	it("does not let a __proto__ key give the query inherited values", () => {
		for (const query of ["__proto__[]=x", "__proto__%5B%5D=x"]) {
			const parsed = parseQuery(`/posts?${query}`);
			expect(parsed.length).toBeUndefined();
			expect(parsed.push).toBeUndefined();
		}
	});

	it("parses queries like URLSearchParams", () => {
		for (const query of [
			"",
			"a",
			"a=&=b&&c=d=e",
			"a&b&c=d",
			"url=http://localhost/?page=2",
			"name=a+b&encoded=%C3%A4%20x&bad=%E0%A4%A&tags%5B%5D=x",
		]) {
			expect(parseQuery(`http://localhost/posts?${query}`)).toEqual(
				Object.fromEntries(
					[...new URLSearchParams(query)].map(([key, value]) =>
						key.endsWith("[]") ? [key.slice(0, -2), [value]] : [key, value],
					),
				),
			);
		}
	});

	it("merges stacked schema outputs with later keys taking precedence", async () => {
		const definition = route.post("/")["~betterrest"];
		const stacked = {
			...definition,
			request: {
				body: [
					schema(() => ({ value: { first: true, shared: 1 } })),
					schema(async () => ({ value: { second: true, shared: 2 } })),
				],
			},
		};
		expect((await validateRequestSegments(stacked, {})).body).toEqual({
			first: true,
			second: true,
			shared: 2,
		});
	});

	it("validates stream data while preserving SSE metadata and reports stream failures lazily", async () => {
		async function* values() {
			yield sseEvent("1", { id: "event-1" });
			yield "bad";
		}
		const chunks = validateResponseStreamChunks(
			values(),
			schema((value) =>
				value === "1"
					? { value: 1 }
					: { issues: [{ message: "invalid chunk" }] },
			),
		);
		expect((await chunks.next()).value).toMatchObject({
			data: 1,
			id: "event-1",
		});
		await expect(chunks.next()).rejects.toMatchObject({
			cause: { body: [{ message: "invalid chunk" }], headers: [] },
		});
	});
});
