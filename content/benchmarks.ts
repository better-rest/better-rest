// The tables of the benchmark repository's results, fetched from GitHub once
// per build with a better-rest client of a contract for its results files.
// components/BenchmarkResults.astro renders them, and `agents.markdownComponents`
// in blume.config.ts gives agents the same tables as Markdown.
import { bodyCodec, createClient, jsonCodec, route } from "@better-rest/core";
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

/** The results files of https://github.com/simoalanne/rest-rpc-benchmarks. */
export const contract = {
	http: route.get("/http.json").response(results),
	typecheck: route.get("/typecheck.json").response(results),
	bundle: route.get("/bundle.json").response(results),
};

export type BenchmarkName = keyof typeof contract;

// GitHub serves raw files as `text/plain`, so its bodies are read as JSON.
const githubJson = bodyCodec("text/plain", {
	deserialize: jsonCodec.deserialize,
});

const client = createClient(contract, {
	origin: "https://raw.githubusercontent.com",
	mountPath: "/simoalanne/rest-rpc-benchmarks/main/results",
	bodyCodecs: [githubJson],
	// GitHub's CDN caches compressed copies apart, for 5 minutes, and can serve
	// an old one after a push while the uncompressed copy is already new.
	headers: { "accept-encoding": "identity" },
	validateResponses: true,
});

let loaded: Promise<Record<BenchmarkName, Table[]>> | undefined;

/** Every benchmark's tables, fetched once. */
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
		(error: unknown) => {
			throw new Error(
				"Reading the benchmark tables from rest-rpc-benchmarks/results/*.json on GitHub failed.",
				{ cause: error },
			);
		},
	));

const markdownCell = (cell: Cell) =>
	typeof cell === "string" ? cell : `\`${cell.code}\``;

/** Tables as Markdown, each under its caption. */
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
