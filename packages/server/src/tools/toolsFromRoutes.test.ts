import { raw, RouteError, routeError, sse, type } from "@better-rest/core";
import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";
import { route } from "../builder/routeBuilder.ts";
import { createToolsFromRoutes, type ToolResult } from "./toolsFromRoutes.ts";

// Schemas whose JSON Schema the converter returns, as a schema library's would.
const jsonSchemas = new WeakMap<StandardSchemaV1, Record<string, unknown>>();
const schema = <T>(json: Record<string, unknown>): StandardSchemaV1<T, T> => {
	const created = type<T>();
	jsonSchemas.set(created, json);
	return created;
};
const schemaConverter = (value: StandardSchemaV1) => jsonSchemas.get(value);

const standardJsonSchema = <T>(
	json: Record<string, unknown>,
): StandardSchemaV1<T, T> => {
	const created = type<T>();
	const convert = () => json;
	return {
		"~standard": {
			...created["~standard"],
			jsonSchema: { input: convert, output: convert },
		},
	} as StandardSchemaV1<T, T>;
};

const post = { id: "1", title: "Hello", body: "First post" };
const postJson = { type: "object", properties: { id: { type: "string" } } };

const errorOf = (result: ToolResult) => JSON.parse(result.content[0]!.text);

describe("createToolsFromRoutes", () => {
	it("creates a tool for each route that takes and returns JSON", () => {
		const tools = createToolsFromRoutes(
			{
				posts: {
					get: route
						.get("/posts/:id")
						.response(schema<typeof post>(postJson))
						.openAPI({ summary: "Get a post" })
						.handler(() => post),
					import: route
						.post("/posts/import")
						.headers(
							schema<{ "content-type": "text/csv" }>({
								type: "object",
								properties: { "content-type": { const: "text/csv" } },
							}),
						)
						.body(type<string>())
						.handler(() => undefined),
					events: route
						.get("/posts/events")
						.response(sse(type<typeof post>()))
						.handler(async function* () {}),
					file: route
						.get("/posts/file")
						.response(raw())
						.handler(() => new Response()),
				},
			},
			{ schemaConverter },
		);
		expect(tools).toHaveLength(1);
		expect(tools[0]!.routePath).toEqual(["posts", "get"]);
		expect(tools[0]!.definition).toEqual({
			name: "posts_get",
			title: "Get a post",
			description: "Get a post",
			inputSchema: {
				type: "object",
				properties: {
					params: {
						type: "object",
						properties: { id: { type: "string" } },
						required: ["id"],
					},
				},
				required: ["params"],
			},
			outputSchema: postJson,
			annotations: { readOnlyHint: true },
		});
	});

	it("converts schemas that implement Standard JSON Schema without a converter", () => {
		const [tool] = createToolsFromRoutes({
			posts: {
				get: route
					.get("/posts")
					.response(standardJsonSchema<typeof post>(postJson))
					.handler(() => post),
			},
		});
		expect(tool!.definition.outputSchema).toEqual(postJson);
	});

	it("returns the body as structured content and text", async () => {
		const [object, text, empty] = createToolsFromRoutes({
			object: route.get("/object").handler(() => ({ at: new Date(0) })),
			text: route.get("/text").handler(() => "hi"),
			empty: route.delete("/empty").handler(() => undefined),
		});
		const at = new Date(0).toJSON();
		expect(await object!.call({})).toEqual({
			content: [{ type: "text", text: JSON.stringify({ at }) }],
			structuredContent: { at },
		});
		expect(await text!.call({})).toEqual({
			content: [{ type: "text", text: "hi" }],
			structuredContent: "hi",
		});
		expect(await empty!.call({})).toEqual({ content: [] });
	});

	it("returns errors as results and reports them", async () => {
		const onError = vi.fn();
		const failure = new Error("database password is hunter2");
		const NotFound = routeError("POST_NOT_FOUND", {
			status: 404,
			data: type<{ id: string }>(),
		});
		// Libraries add fields to issues, such as the input, which can be a bigint.
		const tooBig: StandardSchemaV1 = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: () => ({
					issues: [{ message: "too big", path: [{ key: "id" }], input: 10n }],
				}),
			},
		};
		const [missing, broken, binary, unencodable, invalid] =
			createToolsFromRoutes(
				{
					missing: route
						.get("/posts/:id")
						.error(NotFound)
						.handler(({ params, errors }) => {
							throw errors.POST_NOT_FOUND({ data: params });
						}),
					broken: route.get("/broken").handler(() => {
						throw failure;
					}),
					binary: route.get("/binary").handler(() => new Blob(["data"])),
					unencodable: route.get("/unencodable").handler((): string => {
						throw new RouteError("LIMITED", { status: 429, data: { at: 1n } });
					}),
					invalid: route
						.post("/invalid")
						.body(tooBig)
						.handler(() => "ok"),
				},
				{ onError },
			);

		const notFound = await missing!.call({ params: { id: "2" } });
		expect(notFound.isError).toBe(true);
		expect(errorOf(notFound)).toEqual({
			code: "POST_NOT_FOUND",
			status: 404,
			message: expect.any(String),
			data: { id: "2" },
		});
		expect(onError).toHaveBeenLastCalledWith(
			expect.objectContaining({ code: "POST_NOT_FOUND" }),
		);

		const internal = await broken!.call({});
		expect(internal.content[0]!.text).not.toContain("hunter2");
		expect(errorOf(internal)).toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
		expect(onError).toHaveBeenLastCalledWith(
			expect.objectContaining({
				code: "INTERNAL_SERVER_ERROR",
				cause: failure,
			}),
		);

		expect(errorOf(await binary!.call({}))).toMatchObject({
			code: "INTERNAL_SERVER_ERROR",
		});
		expect(errorOf(await unencodable!.call({}))).toMatchObject({
			code: "INTERNAL_SERVER_ERROR",
		});

		// The model receives the message and path of each issue, to fix its input.
		expect(errorOf(await invalid!.call({ body: {} }))).toEqual({
			code: "REQUEST_VALIDATION_FAILED",
			status: 400,
			message: expect.any(String),
			data: {
				body: [{ message: "too big", path: ["id"] }],
				query: [],
				params: [],
				headers: [],
			},
		});
	});

	it("passes the host's context", async () => {
		const [me] = createToolsFromRoutes({
			me: route
				.$context<{ user: string }>()
				.get("/me")
				.handler(({ context }) => ({ user: context.user })),
		});
		const result = await me!.call({}, { context: { user: "ada" } });
		expect(result.structuredContent).toEqual({ user: "ada" });
	});

	it("throws when two routes have the same tool name", () => {
		const handler = route.get("/").handler(() => "ok");
		expect(() =>
			createToolsFromRoutes({ "a.b": handler, a_b: handler }),
		).toThrow();
	});
});
