import { route } from "../builder/routeBuilder.ts";
import { mergeTools } from "./mergeTools.ts";
import { createToolsFromRoutes } from "./toolsFromRoutes.ts";

const tools = createToolsFromRoutes({
	posts: {
		get: route
			.get("/posts/:id")
			.openAPI({ summary: "Get a post" })
			.handler(({ params }) => ({ id: params.id })),
		create: route.post("/posts").handler(() => ({ id: "2" })),
	},
});
const { searchTools, callReadTool, callWriteTool } = mergeTools(tools);

describe("mergeTools", () => {
	it("finds tools by words, or lists every tool when none match", async () => {
		const { structuredContent } = await searchTools.call({ query: "GET post" });
		expect(structuredContent).toMatchObject({ tools: [{ name: "posts_get" }] });
		const unmatched = await searchTools.call({ query: "invoice" });
		expect(unmatched).toEqual(await searchTools.call({}));
	});

	it("returns the definitions of the named tools", async () => {
		const { structuredContent } = await searchTools.call({
			names: ["posts_get"],
		});
		expect(structuredContent).toEqual({ tools: [tools[0]!.definition] });
	});

	it("calls only read-only tools with the read tool", async () => {
		expect(
			await callReadTool.call({
				name: "posts_get",
				arguments: { params: { id: "1" } },
			}),
		).toMatchObject({ structuredContent: { id: "1" } });
		expect(await callReadTool.call({ name: "posts_create" })).toMatchObject({
			isError: true,
		});
		expect(await callWriteTool.call({ name: "posts_create" })).toMatchObject({
			structuredContent: { id: "2" },
		});
	});

	it("throws when two tools have the same name", () => {
		expect(() => mergeTools([tools[0]!, tools[0]!])).toThrow();
	});
});
