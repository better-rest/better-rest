import { globSync, readFileSync } from "node:fs";
import corePackage from "../packages/core/package.json" with { type: "json" };

// Prints the release notes of the current version: the changelog entries of every
// package, with those of the same changeset listed once.

const { version } = corePackage;
const repoUrl = "https://github.com/better-rest/better-rest";

const packagesByEntry = new Map<string, string[]>();
for (const file of globSync("packages/*/CHANGELOG.md").sort()) {
	const name = file.split(/[\\/]/)[1];
	const section = readFileSync(file, "utf8")
		.split(/^## /m)
		.find((text) => text.startsWith(`${version}\n`));
	for (const [, entry] of section?.matchAll(/^- (.+)$/gm) ?? []) {
		packagesByEntry.set(entry, [...(packagesByEntry.get(entry) ?? []), name]);
	}
}
if (packagesByEntry.size === 0) {
	throw new Error(`No changelog entries found for ${version}.`);
}

const notes = [...packagesByEntry].map(([entry, names]) => {
	const [, commit, text] = /^(?:([0-9a-f]{7,40}): )?(.+)$/.exec(entry)!;
	const link = commit ? ` ([${commit}](${repoUrl}/commit/${commit}))` : "";
	return { names: names.join(", "), text: `${text.trim()}${link}` };
});
notes.sort(
	(a, b) => a.names.localeCompare(b.names) || a.text.localeCompare(b.text),
);
console.log(
	notes.map(({ names, text }) => `${names}:\n- ${text}`).join("\n\n"),
);
