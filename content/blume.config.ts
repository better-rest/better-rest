import { defineConfig } from "blume";
import { vercel } from "blume/deploy";
import { filesystem, githubReleases } from "blume/sources";
import {
	type BenchmarkName,
	loadBenchmarks,
	tablesMarkdown,
} from "./benchmarks.ts";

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
		skills: "../skills",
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
			githubReleases({
				prefix: "changelog",
				owner: "simoalanne",
				prereleases: true,
				repo: "rest-rpc",
			}),
		],
	},
	redirects: [{ from: "/", to: "/docs", status: 307 }],
	search: {
		indexing: { includeCodeBlocks: true },
	},
	github: {
		owner: "simoalanne",
		repo: "rest-rpc",
	},
	navigation: {
		sidebar: { display: "group" },
		tabs: [
			{ label: "Docs", path: "/docs", href: "/docs" },
			{ label: "Changelog", path: "/changelog", href: "/changelog" },
		],
	},
	theme: {
		accent: {
			light: "#1F5C4A",
			dark: "#27705B",
		},
	},
});
