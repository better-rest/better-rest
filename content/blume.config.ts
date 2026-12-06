import { defineConfig } from "blume";
import { vercel } from "blume/deploy";
import { filesystem } from "blume/sources";
import {
	type BenchmarkName,
	loadBenchmarks,
	tablesMarkdown,
} from "./benchmarks.ts";
import { accent, codeThemes } from "./code-theme.ts";

const releases = "https://github.com/simoalanne/rest-rpc/releases";

// The comparison page's benchmark results, fetched from GitHub once per build.
const benchmarks = await loadBenchmarks();

export default defineConfig({
	title: "rest-rpc",
	description: "Type-safe REST APIs, for developers and agents",
	logo: {
		image: "/icon.svg",
		text: "rest-rpc",
	},
	deployment: vercel({ site: "https://rest-rpc.vercel.app" }),
	agents: {
		mcp: {
			enabled: true,
			route: "/mcp",
			instructions:
				"Use this server to search and read the latest rest-rpc documentation. Start with search_docs, then read relevant pages with get_page before answering API usage questions.",
		},
		// <BenchmarkResults> as Markdown, for the page's `.md` copy and agents.
		markdownComponents: {
			BenchmarkResults: ({ props }) => {
				const tables = benchmarks[props.name as BenchmarkName];
				return tables ? tablesMarkdown(tables) : null;
			},
		},
	},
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
		owner: "simoalanne",
		repo: "rest-rpc",
	},
	navigation: {
		// The header links the repository, so the footer doesn't.
		repo: false,
		sidebar: { display: "group" },
		// theme.css draws this as an icon button.
		actions: [
			{ label: "GitHub", href: "https://github.com/simoalanne/rest-rpc" },
		],
		tabs: [{ label: "Docs", path: "/docs", href: "/docs" }],
	},
	footer: {
		copyright: "MIT License",
		links: [
			{ label: "Docs", href: "/docs" },
			{ label: "Cheatsheet", href: "/docs/cheatsheet" },
			{ label: "Releases", href: releases },
			{ label: "llms.txt", href: "/llms.txt" },
			{ label: "npm", href: "https://www.npmjs.com/package/@rest-rpc/server" },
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
