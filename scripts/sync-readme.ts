import fs from "node:fs";
import path from "node:path";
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

const formatPath = (root: string, filePath: string) =>
	path.relative(root, filePath).replaceAll(path.sep, "/");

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

const getTargets = (root: string, readme: string) => {
	const packagesDir = path.join(root, "packages");
	const packageReadmes = fs
		.readdirSync(packagesDir)
		.map((name) => path.join(packagesDir, name))
		.filter((packageDir) =>
			fs.existsSync(path.join(packageDir, "package.json")),
		)
		.map((packageDir) => [path.join(packageDir, "README.md"), readme] as const);

	return [
		[path.join(root, "README.md"), readme] as const,
		...packageReadmes,
		[path.join(root, cheatsheetPath), toCheatsheet(readme)] as const,
	];
};

const run = () => {
	const root = process.cwd();
	const check = process.argv.includes("--check");
	const readme = withContents(
		fs.readFileSync(path.join(root, "README.md"), "utf8"),
	);
	const outdated = getTargets(root, readme).filter(
		([filePath, content]) =>
			!fs.existsSync(filePath) || fs.readFileSync(filePath, "utf8") !== content,
	);

	if (check) {
		if (outdated.length > 0) {
			console.error("README sync check failed. Run `pnpm run readme:sync`:\n");
			console.error(
				outdated
					.map(([filePath]) => `- ${formatPath(root, filePath)}`)
					.join("\n"),
			);
			process.exitCode = 1;
		} else {
			console.log("README sync check passed.");
		}
		return;
	}

	for (const [filePath, content] of outdated) {
		fs.writeFileSync(filePath, content);
		console.log(`Updated ${formatPath(root, filePath)}`);
	}
};

run();
