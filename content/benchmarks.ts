// The tables are rendered by components/BenchmarkResults.astro, and by
// `agents.markdownComponents` in blume.config.ts as Markdown for agents.
import { createClient, route } from "@better-rest/core";
import * as z from "zod";

const cell = z.union([z.string(), z.object({ code: z.string() })]);
const results = z.object({
	tables: z.array(
		z.object({
			caption: z.string(),
			headers: z.array(cell),
			align: z.array(z.enum(["left", "right"])),
			rows: z.array(z.array(cell)),
		}),
	),
});

export type Cell = z.infer<typeof cell>;
export type Table = z.infer<typeof results>["tables"][number];

// The results files of https://github.com/better-rest/benchmarks.
export const contract = {
	http: route.get("/http.json").response(results),
	typecheck: route.get("/typecheck.json").response(results),
	bundle: route.get("/bundle.json").response(results),
};

export type BenchmarkName = keyof typeof contract;

const client = createClient(contract, {
	origin: "https://raw.githubusercontent.com",
	mountPath: "/better-rest/benchmarks/main/results",
	fetch: async (request, init, route) => {
		const { body, status } = await fetch(request, init);
		// GitHub serves raw files as `text/plain`, so they are relabeled as JSON.
		const response = new Response(body, {
			status,
			headers: { "content-type": "application/json" },
		});
		// The files come from another repository, so their shape is checked.
		const result = await route.responses?.[status]?.body?.[
			"~standard"
		].validate(await response.clone().json());
		if (result?.issues) {
			throw new Error("The response failed validation.", {
				cause: result.issues,
			});
		}
		return response;
	},
	// GitHub's CDN caches compressed copies apart, for 5 minutes, and can serve
	// an old one after a push while the uncompressed copy is already new.
	headers: { "accept-encoding": "identity" },
});

let loaded: Promise<Record<BenchmarkName, Table[]>> | undefined;

export const loadBenchmarks = () =>
	(loaded ??= Promise.all([
		client.http(),
		client.typecheck(),
		client.bundle(),
	]).then(
		([http, typecheck, bundle]) => ({
			http: http.body.tables,
			typecheck: typecheck.body.tables,
			bundle: bundle.body.tables,
		}),
		(cause: unknown) => {
			const message =
				"Reading the benchmark tables from better-rest/benchmarks/results/*.json on GitHub failed.";
			// These requests fail now and then in CI, which only checks the docs. The
			// build that is deployed still fails.
			if (!process.env.GITHUB_ACTIONS) throw new Error(message, { cause });
			console.warn(message, cause);
			return { http: [], typecheck: [], bundle: [] };
		},
	));

const markdownCell = (cell: Cell) =>
	typeof cell === "string" ? cell : `\`${cell.code}\``;

export const tablesMarkdown = (tables: Table[]) =>
	tables
		.flatMap(({ caption, headers, align, rows }) => [
			caption,
			[
				`| ${headers.map(markdownCell).join(" | ")} |`,
				`| ${align.map((side) => (side === "left" ? "---" : "---:")).join(" | ")} |`,
				...rows.map((row) => `| ${row.map(markdownCell).join(" | ")} |`),
			].join("\n"),
		])
		.join("\n\n");
