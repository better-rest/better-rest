import { defineConfig } from "blume";
import { vercel } from "blume/deploy";
import { filesystem } from "blume/sources";
import {
	type BenchmarkName,
	loadBenchmarks,
	tablesMarkdown,
} from "./benchmarks.ts";
import { accent, codeThemes } from "./code-theme.ts";

const releases = "https://github.com/better-rest/better-rest/releases";

// The comparison page's benchmark results, fetched from GitHub once per build.
const benchmarks = await loadBenchmarks();

export default defineConfig({
	title: "better-rest",
	description: "Type-safe REST APIs, for developers and agents",
	logo: {
		image: "/icon.svg",
		text: "better-rest",
	},
	deployment: vercel({ site: "https://better-rest.vercel.app" }),
	agents: {
		mcp: {
			enabled: true,
			route: "/mcp",
			instructions:
				"Use this server to search and read the latest better-rest documentation. Start with search_docs, then read relevant pages with get_page before answering API usage questions.",
		},
		// <BenchmarkResults> as Markdown, for the page's `.md` copy and agents.
		markdownComponents: {
			BenchmarkResults: ({ props }) => {
				const tables = benchmarks[props.name as BenchmarkName];
				return tables ? tablesMarkdown(tables) : null;
			},
		},
	},
	// The landing page introduces the library, so the docs start at the quickstart.
	redirects: [{ from: "/docs", to: "/docs/quickstart" }],
	content: {
		sources: [
			filesystem({
				root: ".",
				include: ["docs/**/*.{md,mdx}"],
			}),
		],
	},
	markdown: {
		code: {
			icons: true,
			theme: codeThemes,
		},
	},
	search: {
		indexing: { includeCodeBlocks: true },
	},
	github: {
		owner: "better-rest",
		repo: "better-rest",
	},
	navigation: {
		// The header links the repository, so the footer doesn't.
		repo: false,
		sidebar: { display: "group" },
		// theme.css draws this as an icon button.
		actions: [
			{ label: "GitHub", href: "https://github.com/better-rest/better-rest" },
		],
		tabs: [{ label: "Docs", path: "/docs", href: "/docs/quickstart" }],
	},
	footer: {
		copyright: "MIT License",
		links: [
			{ label: "Docs", href: "/docs/quickstart" },
			{ label: "Cheatsheet", href: "/docs/cheatsheet" },
			{ label: "Releases", href: releases },
			{ label: "llms.txt", href: "/llms.txt" },
			{
				label: "npm",
				href: "https://www.npmjs.com/package/@better-rest/server",
			},
		],
	},
	theme: {
		accent,
		background: {
			light: "#FBFCFB",
			dark: "#0B0E0D",
		},
		radius: "sm",
		fonts: {
			display: "geist",
			body: "geist",
			mono: "geist-mono",
		},
	},
});
