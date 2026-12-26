import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";
import {
	createApp,
	type App,
	type CreateAppOptions,
} from "@better-rest/server";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { toNodeHandler as toSrvxHandler } from "srvx/node";
import { createApp as createNodeApp } from "../../src/node/index.ts";
import type { RuntimeImplementationTree } from "../../src/routing/match.ts";

type Run = (url: string) => Promise<void>;

const serveNode = async (listener: RequestListener, run: Run) => {
	const server = createServer(listener);
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolve);
	});
	try {
		await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
	} finally {
		await new Promise<void>((resolve, reject) =>
			server.close((error) => (error ? reject(error) : resolve())),
		);
	}
};

type BunServer = {
	url: URL;
	stop(closeActiveConnections?: boolean): Promise<void>;
};

const bun = (globalThis as { Bun?: { serve(options: object): BunServer } }).Bun;

const serveBun = async (options: Partial<App>, run: Run) => {
	const server = bun!.serve({
		...options,
		hostname: "127.0.0.1",
		port: 0,
		development: false,
		// Bun otherwise prints the errors of streams that fail.
		error: () => new Response(null, { status: 500 }),
	});
	try {
		await run(server.url.origin);
	} finally {
		await server.stop(true);
	}
};

const createServe =
	(serveApp: (app: App, run: Run) => Promise<void>) =>
	(
		routes: RuntimeImplementationTree,
		options: CreateAppOptions<[], object>,
		run: Run,
	) =>
		// The cases use initial context that the generic route tree type omits.
		serveApp(createApp(routes, options as never), run);

// Every case runs on each of these. The suite runs on Node and on Bun.
export const runtimes = bun
	? [
			{
				name: "Bun fetch",
				serve: createServe(({ fetch }, run) => serveBun({ fetch }, run)),
			},
			// Bun matches the app's `routes` with its own router.
			{ name: "Bun routes", serve: createServe(serveBun) },
		]
	: [
			{
				name: "Node",
				serve: (
					routes: RuntimeImplementationTree,
					options: CreateAppOptions<[], object>,
					run: Run,
				) => serveNode(createNodeApp(routes, options as never), run),
			},
			// An app's `fetch` on Node, as frameworks such as Next.js use it.
			{
				name: "Node fetch",
				serve: createServe(({ fetch }, run) =>
					serveNode(toSrvxHandler(fetch), run),
				),
			},
		];

export const invalid: StandardSchemaV1<unknown, unknown> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate: () => ({ issues: [{ message: "invalid value" }] }),
	},
};

export const postJson = (url: string, body: unknown) =>
	fetch(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
