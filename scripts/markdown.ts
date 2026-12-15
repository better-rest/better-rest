export const docsUrl = "https://better-rest.vercel.app/docs/";
export const contentsHeading = "## Contents";

export const getHeadings = (markdown: string) => {
	let inCode = false;
	return markdown.split("\n").flatMap((line) => {
		if (line.startsWith("```")) inCode = !inCode;
		const match = !inCode && /^(##|###) (.+)$/.exec(line);
		if (!match || line === contentsHeading) return [];
		const text = match[2]
			.replaceAll(/\[([^\]]+)\]\([^)]+\)/g, "$1")
			.replaceAll("`", "");
		return [{ depth: match[1].length, text }];
	});
};

// Matches GitHub's heading anchors, including the suffix of repeated headings.
export const toAnchors = (texts: readonly string[]) => {
	const seen = new Map<string, number>();
	return texts.map((text) => {
		const slug = text
			.toLowerCase()
			.replaceAll(/[^\p{L}\p{N}\s-]/gu, "")
			.replaceAll(" ", "-");
		const count = seen.get(slug) ?? 0;
		seen.set(slug, count + 1);
		return count === 0 ? slug : `${slug}-${count}`;
	});
};
