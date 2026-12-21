import { Buffer } from "node:buffer";
import { Readable } from "node:stream";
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

const errorOf = (result: ToolResult) => {
	const [content] = result.content;
	if (content?.type !== "text") throw new Error("Expected a text result.");
	return JSON.parse(content.text);
};

// Calls the tool of a route that returns `body` with `headers`.
const resultOf = (body: unknown, headers: Record<string, string> = {}) => {
	const [tool] = createToolsFromRoutes({
		test: route
			.get("/test")
			.handler(({ respond }) => respond(body, { headers })),
	});
	return tool!.call({});
};

describe("createToolsFromRoutes", () => {
	it("creates a tool for each route that takes JSON", () => {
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
		expect(tools.map((tool) => tool.routePath)).toEqual([
			["posts", "get"],
			["posts", "file"],
		]);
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

	const bytes = new Uint8Array([0, 1, 2, 255]);
	const data = "AAEC/w==";
	const csv = "id,title\n1,Hello";
	const resource = (uri: string, mimeType: string, body: object) => ({
		type: "resource",
		resource: { uri, mimeType, ...body },
	});

	it.each([
		[
			"an image",
			new Blob([bytes], { type: "image/png" }),
			{},
			{ type: "image", data, mimeType: "image/png" },
		],
		[
			"audio",
			bytes,
			{ "content-type": "audio/mpeg" },
			{ type: "audio", data, mimeType: "audio/mpeg" },
		],
		[
			"a file named by its name",
			new File([bytes], "report.pdf", { type: "application/pdf" }),
			{},
			resource("file:///report.pdf", "application/pdf", { blob: data }),
		],
		[
			"a file named by its content disposition",
			new Blob([bytes]).stream(),
			{
				"content-type": "application/zip",
				"content-disposition": 'attachment; filename="post 1.zip"',
			},
			resource("file:///post%201.zip", "application/zip", { blob: data }),
		],
		[
			"a file named by the tool",
			new Blob([bytes]),
			{},
			resource("file:///test", "application/octet-stream", { blob: data }),
		],
		[
			"a Node stream of a file",
			Readable.from([Buffer.from([0, 1]), Buffer.from([2, 255])]),
			{ "content-type": "application/pdf" },
			resource("file:///test", "application/pdf", { blob: data }),
		],
		[
			"plain text",
			"Hello",
			{ "content-type": "text/plain" },
			{
				type: "text",
				text: "Hello",
			},
		],
		[
			"a stream of text",
			(async function* () {
				yield "Hello, ";
				yield "world";
			})(),
			{ "content-type": "text/plain" },
			{ type: "text", text: "Hello, world" },
		],
		[
			"other text with its type",
			csv,
			{ "content-type": "text/csv" },
			resource("file:///test", "text/csv", { text: csv }),
		],
		[
			"a text file",
			new File([csv], "posts.csv", { type: "text/csv" }),
			{},
			resource("file:///posts.csv", "text/csv", { text: csv }),
		],
		[
			"a string by its content type",
			"<svg/>",
			{ "content-type": "image/svg+xml" },
			{ type: "image", data: "PHN2Zy8+", mimeType: "image/svg+xml" },
		],
	])("returns %s as content", async (_, body, headers, content) => {
		expect(await resultOf(body, headers)).toEqual({ content: [content] });
	});

	it.each([
		[
			"events",
			(async function* () {
				yield post;
			})(),
		],
		["a body that isn't JSON, a string or bytes", new URLSearchParams()],
	])("fails a call to a route that returns %s", async (_, body) => {
		expect(errorOf(await resultOf(body))).toMatchObject({
			code: "INTERNAL_SERVER_ERROR",
		});
	});

	it("returns the body of a raw response", async () => {
		const [json, image, events] = createToolsFromRoutes({
			json: route
				.get("/json")
				.response(raw())
				.handler(() => Response.json(post)),
			image: route
				.get("/image")
				.response(raw())
				.handler(
					() =>
						new Response(new Uint8Array([1]), {
							headers: { "content-type": "image/png" },
						}),
				),
			events: route
				.get("/events")
				.response(raw())
				.handler(
					() =>
						new Response("data: {}\n\n", {
							headers: { "content-type": "text/event-stream" },
						}),
				),
		});
		expect(await json!.call({})).toEqual({
			content: [{ type: "text", text: JSON.stringify(post) }],
			structuredContent: post,
		});
		expect(await image!.call({})).toEqual({
			content: [{ type: "image", data: "AQ==", mimeType: "image/png" }],
		});
		expect(errorOf(await events!.call({}))).toMatchObject({
			code: "INTERNAL_SERVER_ERROR",
		});
	});

	it("has an output schema only for a body that is always JSON", () => {
		const [json, csv, raw_] = createToolsFromRoutes(
			{
				json: route
					.get("/json")
					.response(schema<typeof post>(postJson))
					.handler(() => post),
				csv: route
					.get("/csv")
					.response(schema<string>({ type: "string" }), {
						headers: schema<{ "content-type": "text/csv" }>({
							type: "object",
							properties: { "content-type": { const: "text/csv" } },
						}),
					})
					.handler(({ respond }) =>
						respond("id", { headers: { "content-type": "text/csv" } }),
					),
				raw: route
					.get("/raw")
					.response(raw())
					.handler(() => new Response()),
			},
			{ schemaConverter },
		);
		expect(json!.definition.outputSchema).toEqual(postJson);
		expect(csv!.definition.outputSchema).toBeUndefined();
		expect(raw_!.definition.outputSchema).toBeUndefined();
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
		const [missing, broken, bigint, unencodable, invalid] =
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
					bigint: route.get("/bigint").handler(() => ({ views: 1n })),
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
		expect(JSON.stringify(internal)).not.toContain("hunter2");
		expect(errorOf(internal)).toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
		expect(onError).toHaveBeenLastCalledWith(
			expect.objectContaining({
				code: "INTERNAL_SERVER_ERROR",
				cause: failure,
			}),
		);

		expect(errorOf(await bigint!.call({}))).toMatchObject({
			code: "INTERNAL_SERVER_ERROR",
		});
		expect(errorOf(await unencodable!.call({}))).toMatchObject({
			code: "INTERNAL_SERVER_ERROR",
		});

		// The model receives the message and path of each issue, to fix its input.
		expect(errorOf(await invalid!.call({ body: {} }))).toEqual({
			code: "BAD_REQUEST",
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
