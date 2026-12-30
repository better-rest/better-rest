import fs from "node:fs";
import process from "node:process";
import { docsUrl, getHeadings, toAnchors } from "./markdown.ts";

// Blume checks the links between docs pages, but not the ones in TSDoc.

const docsDir = "content/docs/";

const pages = new Map(
	fs.globSync(`${docsDir}**/*.mdx`).map((file) => {
		const headings = getHeadings(fs.readFileSync(file, "utf8"));
		return [
			file.slice(docsDir.length, -".mdx".length),
			new Set(toAnchors(headings.map(({ text }) => text))),
		];
	}),
);

const isBroken = (link: string) => {
	const [page, anchor] = link.slice(docsUrl.length).split("#");
	const anchors = pages.get(page!);
	return !anchors || (anchor !== undefined && !anchors.has(anchor));
};

const broken = fs.globSync("packages/*/src/**/*.ts").flatMap((file) =>
	fs
		.readFileSync(file, "utf8")
		.split("\n")
		.flatMap((line, index) =>
			// A link without a slash is to a symbol.
			(line.match(/(?<=\{@link )[^\s}]*\/[^\s}]*/g) ?? [])
				.filter((link) =>
					link.startsWith(docsUrl) ? isBroken(link) : !URL.canParse(link),
				)
				.map((link) => `- ${file}:${index + 1}: ${link}`),
		),
);

if (broken.length > 0) {
	console.error(`Broken docs links in TSDoc:\n\n${broken.join("\n")}`);
	process.exitCode = 1;
} else {
	console.log("TSDoc links check passed.");
}
