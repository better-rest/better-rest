import fs from "node:fs";
import process from "node:process";
import {
	contentsHeading,
	docsUrl,
	getHeadings,
	toAnchors,
} from "./markdown.ts";

// The root README.md is the source. Its table of contents is generated from
// its headings. Package READMEs are copies of it, and the docs cheatsheet page
// is the same content with frontmatter, site-relative docs links, and no table
// of contents, since the docs site renders its own.
const cheatsheetPath = "content/docs/cheatsheet.mdx";

const frontmatter = `---
title: Cheatsheet
description: Common better-rest patterns, each a complete example, with links to the documentation.
sidebar:
  icon: scroll-text
---
`;

const removeContents = (markdown: string) =>
	markdown.replace(
		new RegExp(`${contentsHeading}\\n[\\s\\S]*?(?=^## )`, "m"),
		"",
	);

const withContents = (readme: string) => {
	const body = removeContents(readme);
	const headings = getHeadings(body);
	const anchors = toAnchors(headings.map(({ text }) => text));
	const items = headings.map(
		({ depth, text }, index) =>
			`${depth === 3 ? "  " : ""}- [${text}](#${anchors[index]})`,
	);
	const contents = `${contentsHeading}\n\n${items.join("\n")}\n\n`;
	const firstSection = body.search(/^## /m);
	return body.slice(0, firstSection) + contents + body.slice(firstSection);
};

// GitHub and npm don't render code block titles, so the README names a file
// in a first-line comment, which the docs page renders as the block's title.
const toCodeBlockTitles = (markdown: string) =>
	markdown.replaceAll(
		/^```(\w+)\n\/\/ ([\w./-]+\.\w+)\n/gm,
		(_, language, fileName) => `\`\`\`${language} ${fileName}\n`,
	);

const toCheatsheet = (readme: string) => {
	// The page title comes from the frontmatter, so drop the README heading.
	const body = toCodeBlockTitles(removeContents(readme))
		.replace(/^# .*\n+/, "")
		.replaceAll(docsUrl, "/docs/");
	return `${frontmatter}\n${body}`;
};

const readme = withContents(fs.readFileSync("README.md", "utf8"));
const outdated = [
	["README.md", readme],
	...fs
		.globSync("packages/*/package.json")
		.map((file) => [file.replace("package.json", "README.md"), readme]),
	[cheatsheetPath, toCheatsheet(readme)],
].filter(
	([file, content]) =>
		!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== content,
);

if (!process.argv.includes("--check")) {
	for (const [file, content] of outdated) {
		fs.writeFileSync(file, content);
		console.log(`Updated ${file}`);
	}
} else if (outdated.length > 0) {
	console.error("README sync check failed. Run `pnpm run readme:sync`:\n");
	console.error(outdated.map(([file]) => `- ${file}`).join("\n"));
	process.exitCode = 1;
} else {
	console.log("README sync check passed.");
}
