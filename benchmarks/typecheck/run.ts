import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { scenarios, type Scenario } from "./scenarios.ts";

const run = promisify(execFile);
const dir = import.meta.dirname;
const generated = path.join(dir, "generated");
const sources = path.join(dir, "scenarios");
const baselinePath = path.join(dir, "baseline.json");
const tsc = path.resolve(dir, "../../node_modules/.bin/tsc");

const args = process.argv.slice(2);
const save = args.includes("--save");
const filters = args.filter((arg) => !arg.startsWith("--"));

type Metrics = {
	types: number;
	instantiations: number;
	memory: number;
	checkTime: number;
};

type Result = Metrics & { routes: number };

type Files = Record<string, string>;

const COPY = "$N";

// Copies of `$N` files are written for each index, and lines with `$N` in
// other files are repeated for each. Imports of an extended scenario's files
// become imports of the same folder.
const expand = (files: Files, count: number): Files => {
	const result: Files = {};
	for (const [file, content] of Object.entries(files)) {
		const local = content.replaceAll(/"\.\.\/[\w-]+\//g, '"./');
		if (file.includes(COPY)) {
			for (let i = 0; i < count; i++) {
				result[file.replaceAll(COPY, String(i))] = local.replaceAll(
					COPY,
					String(i),
				);
			}
			continue;
		}
		result[file] = local
			.split("\n")
			.flatMap((line) =>
				line.includes(COPY)
					? Array.from({ length: count }, (_, i) =>
							line.replaceAll(COPY, String(i)),
						)
					: [line],
			)
			.join("\n");
	}
	return result;
};

const readScenario = async (name: string): Promise<Files> => {
	const scenarioDir = path.join(sources, name);
	const files: Files = {};
	for (const file of await fs.readdir(scenarioDir)) {
		files[file] = await fs.readFile(path.join(scenarioDir, file), "utf8");
	}
	return files;
};

const scenarioFiles = async (scenario: Scenario): Promise<Files> => ({
	...(scenario.extends ? await readScenario(scenario.extends) : {}),
	...(await readScenario(scenario.name)),
});

const tsconfig = JSON.stringify(
	{ extends: "../../../tsconfig.json", include: ["*.ts"], exclude: [] },
	null,
	"\t",
);

const imports = await fs.readFile(path.join(dir, "imports.ts"), "utf8");

const writeProject = async (name: string, files: Files) => {
	const projectDir = path.join(generated, name);
	await fs.rm(projectDir, { recursive: true, force: true });
	await fs.mkdir(projectDir, { recursive: true });
	const all = { ...files, "imports.ts": imports, "tsconfig.json": tsconfig };
	await Promise.all(
		Object.entries(all).map(([file, content]) =>
			fs.writeFile(path.join(projectDir, file), content),
		),
	);
	return projectDir;
};

const readMetric = (output: string, label: string) => {
	const match = new RegExp(`^${label}:\\s+([\\d.]+)`, "m").exec(output);
	if (!match) throw new Error(`No "${label}" in tsc output:\n${output}`);
	return Number(match[1]);
};

// A single checker counts each type once, so the counts don't depend on how
// files are split between checkers.
const check = async (projectDir: string): Promise<Metrics> => {
	const { stdout } = await run(
		tsc,
		["-p", projectDir, "--noEmit", "--singleThreaded", "--extendedDiagnostics"],
		{ maxBuffer: 64 * 1024 * 1024 },
	).catch((error: { stdout?: string }) => {
		const lines = (error.stdout ?? "")
			.split("\n")
			.filter((line) => line.includes("error TS"));
		throw new Error(
			`Type errors in ${projectDir}:\n${lines.slice(0, 20).join("\n")}`,
		);
	});
	return {
		types: readMetric(stdout, "Types"),
		instantiations: readMetric(stdout, "Instantiations"),
		memory: readMetric(stdout, "Memory used"),
		checkTime: readMetric(stdout, "Check time"),
	};
};

// Runs a few checks at once, since each is single-threaded.
const mapLimited = async <T, R>(
	items: T[],
	limit: number,
	fn: (item: T) => Promise<R>,
) => {
	const results: R[] = [];
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const index = next++;
			results[index] = await fn(items[index]!);
		}
	};
	await Promise.all(Array.from({ length: limit }, worker));
	return results;
};

const selected = scenarios.filter(
	(scenario) =>
		filters.length === 0 ||
		filters.some((filter) => scenario.name.includes(filter)),
);

const baseDir = await writeProject("base", {});
const projects = await Promise.all(
	selected.map(async (scenario) =>
		writeProject(
			scenario.name,
			expand(await scenarioFiles(scenario), scenario.count),
		),
	),
);

const limit = Math.max(1, Math.min(os.availableParallelism() - 1, 6));
const [base, ...measured] = await mapLimited(
	[baseDir, ...projects],
	limit,
	check,
);

const results: Record<string, Result> = {};
selected.forEach((scenario, index) => {
	const metrics = measured[index]!;
	results[scenario.name] = {
		routes: scenario.count * scenario.routes,
		types: metrics.types - base!.types,
		instantiations: metrics.instantiations - base!.instantiations,
		memory: metrics.memory - base!.memory,
		checkTime: Math.round((metrics.checkTime - base!.checkTime) * 1000) / 1000,
	};
});

const baseline: Record<string, Result> = await fs
	.readFile(baselinePath, "utf8")
	.then(JSON.parse)
	.catch(() => ({}));

const change = (current: number, previous: number | undefined) => {
	if (previous === undefined || previous === 0) return "";
	const percent = ((current - previous) / previous) * 100;
	return ` (${percent > 0 ? "+" : ""}${percent.toFixed(1)}%)`;
};

const format = (value: number) => value.toLocaleString("en-US");

const rows = Object.entries(results).map(([name, result]) => {
	const previous = baseline[name];
	return {
		scenario: name,
		routes: result.routes,
		instantiations:
			format(result.instantiations) +
			change(result.instantiations, previous?.instantiations),
		"inst/route": format(Math.round(result.instantiations / result.routes)),
		types: format(result.types) + change(result.types, previous?.types),
		"memory (KB)":
			format(result.memory) + change(result.memory, previous?.memory),
		"check (s)": result.checkTime.toFixed(2),
	};
});

console.log(
	`Package cost, subtracted from each scenario: ${format(base!.instantiations)} instantiations, ${format(base!.types)} types`,
);
console.table(rows);
if (Object.keys(baseline).length === 0) {
	console.log(
		"No baseline.json to compare with. Run with --save to write one.",
	);
}

if (save) {
	await fs.writeFile(
		baselinePath,
		`${JSON.stringify({ ...baseline, ...results }, null, "\t")}\n`,
	);
	console.log(`Saved ${path.relative(process.cwd(), baselinePath)}`);
}
