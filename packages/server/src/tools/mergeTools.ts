import type { EmptyObject } from "@better-rest/core/utils";
import type {
	AgentTool,
	JsonValue,
	ToolDefinition,
	ToolResult,
} from "./toolsFromRoutes.ts";

const toJsonResult = (value: JsonValue): ToolResult => ({
	content: [{ type: "text", text: JSON.stringify(value) }],
	structuredContent: value,
});

const searchByWords = <T extends { definition: ToolDefinition }>(
	query: string,
	tools: readonly T[],
) => {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const scores = tools.map(({ definition }) => {
		const text = [definition.name, definition.title, definition.description]
			.join(" ")
			.toLowerCase();
		return words.filter((word) => text.includes(word)).length;
	});
	const best = Math.max(...scores);
	return tools.filter((_, index) => scores[index] === best);
};

// Tools are called by name, so two with the same name throw when the tool is
// created instead of one being unreachable.
const toToolMap = <T extends { definition: ToolDefinition }>(
	tools: readonly T[],
) => {
	const byName = new Map<string, T>();
	for (const tool of tools) {
		if (byName.has(tool.definition.name)) {
			throw new Error(`Two tools have the name "${tool.definition.name}".`);
		}
		byName.set(tool.definition.name, tool);
	}
	return byName;
};

const createSearchTool = <T extends { definition: ToolDefinition }>(
	tools: readonly T[],
	byName: ReadonlyMap<string, T>,
	search: (
		query: string,
		tools: readonly T[],
	) => readonly T[] | Promise<readonly T[]>,
): AgentTool => ({
	definition: {
		name: "search_tools",
		description:
			"Finds tools. Without arguments, lists the name and description of every tool. `query` lists the tools that match it best, or every tool when none match. `names` returns the definitions of those tools, whose `inputSchema` describes the arguments a tool is called with. Call tools whose `annotations` set `readOnlyHint` with `call_read_tool`, and others with `call_write_tool`.",
		inputSchema: {
			type: "object",
			properties: {
				query: { type: "string" },
				names: { type: "array", items: { type: "string" } },
			},
		},
		annotations: { readOnlyHint: true },
	},
	call: async ({ query, names }) => {
		if (Array.isArray(names)) {
			return toJsonResult({
				tools: names.flatMap(
					(name) => byName.get(String(name))?.definition ?? [],
				) as JsonValue[],
			});
		}
		const found = typeof query === "string" ? await search(query, tools) : [];
		return toJsonResult({
			tools: (found.length > 0 ? found : tools).map(
				({ definition: { name, title, description, annotations } }) => ({
					name,
					...(title && { title }),
					...(description && { description }),
					...(annotations && { annotations }),
				}),
			),
		});
	},
});

const createCallTool = <TContext extends object>(
	byName: ReadonlyMap<string, AgentTool<TContext>>,
	definition: Pick<ToolDefinition, "name" | "description" | "annotations">,
): AgentTool<TContext> => ({
	definition: {
		...definition,
		inputSchema: {
			type: "object",
			properties: {
				name: { type: "string" },
				arguments: { type: "object" },
			},
			required: ["name"],
		},
	},
	call: async ({ name, arguments: args }, ...options) => {
		const tool = byName.get(String(name));
		if (tool) {
			return tool.call((args ?? {}) as Record<string, unknown>, ...options);
		}
		const json = {
			code: "TOOL_NOT_FOUND",
			message: `\`${definition.name}\` can't call a tool named "${String(name)}".`,
		};
		return {
			content: [{ type: "text", text: JSON.stringify(json) }],
			isError: true,
		};
	},
});

/**
 * Merges tools into three, `search_tools`, `call_read_tool` and
 * `call_write_tool`, which stay the same size however many tools there are.
 *
 * @remarks `search_tools` finds tools and returns the definitions of those it's
 * asked for. `call_read_tool` calls only tools with `readOnlyHint`, and
 * `call_write_tool` calls any. Two tools with the same name throw.
 *
 * @see {@link https://better-rest.vercel.app/docs/agents/tools#merge-tools}
 */
export function mergeTools<
	TTool extends { definition: ToolDefinition },
	TContext extends object = EmptyObject,
>(
	tools: readonly (TTool & AgentTool<TContext>)[],
	options: {
		/**
		 * Returns the tools that match a query. When it returns none, every tool is
		 * listed. Defaults to the tools whose name, title and description contain
		 * the most words of the query.
		 */
		search?: (
			query: string,
			tools: readonly TTool[],
		) => readonly TTool[] | Promise<readonly TTool[]>;
	} = {},
): {
	/**
	 * Finds tools and their definitions. It calls none of them, so it takes no
	 * context.
	 */
	searchTools: AgentTool;
	/** Calls a tool with `readOnlyHint` by name. */
	callReadTool: AgentTool<TContext>;
	/** Calls a tool by name. */
	callWriteTool: AgentTool<TContext>;
} {
	const byName = toToolMap(tools);
	const readOnly = tools.filter(
		({ definition }) => definition.annotations?.readOnlyHint,
	);
	return {
		searchTools: createSearchTool<TTool>(
			tools,
			byName,
			options.search ?? searchByWords,
		),
		callReadTool: createCallTool(toToolMap(readOnly), {
			name: "call_read_tool",
			description:
				"Calls a read-only tool by its name, with `arguments` as its `inputSchema` describes.",
			annotations: { readOnlyHint: true },
		}),
		callWriteTool: createCallTool(byName, {
			name: "call_write_tool",
			description:
				"Calls a tool that isn't read-only by its name, with `arguments` as its `inputSchema` describes.",
			annotations: { readOnlyHint: false },
		}),
	};
}
