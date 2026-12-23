import { route } from "../builder/routeBuilder.ts";
import { mergeTools } from "./mergeTools.ts";
import { createToolsFromRoutes } from "./toolsFromRoutes.ts";

describe("merged tool types", () => {
	it("requires context only to call tools", () => {
		const tools = createToolsFromRoutes({
			me: route
				.$context<{ user: string }>()
				.get("/me")
				.handler(({ context }) => context.user),
		});
		const { searchTools, callReadTool } = mergeTools(tools);

		void searchTools.call({});
		// @ts-expect-error the routes require `context`
		void callReadTool.call({});
	});
});
