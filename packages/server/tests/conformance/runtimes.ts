import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";
import {
	createCatchAllHandler,
	type CatchAllHandleOptions,
} from "@better-rest/server";
import * as node from "@better-rest/server/node";
import { getRequestListener } from "@hono/node-server";
import {
	createServer,
	type IncomingMessage,
	type RequestListener,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import type { RuntimeImplementationTree } from "../../src/routing/match.ts";

export const withHttpServer = async (
	handler: RequestListener,
	run: (url: string) => Promise<void>,
) => {
	const server = createServer(handler);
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

// A failure after the response started can only be reported by closing the
// connection.
const fail = (res: ServerResponse) => {
	if (res.headersSent) {
		res.destroy();
	} else {
		res.statusCode = 500;
		res.end();
	}
};

const consume = async (req: IncomingMessage) => {
	for await (const _chunk of req);
};

type FetchHandler = (request: Request) => Response | Promise<Response>;

type BunServer = {
	url: URL;
	stop(closeActiveConnections?: boolean): Promise<void>;
};

const bun = (globalThis as { Bun?: { serve(options: object): BunServer } }).Bun;

export const runtime = bun ? "Bun" : "Node";

export const withBunServer = async (
	options: { fetch: FetchHandler; routes?: object },
	run: (url: string) => Promise<void>,
) => {
	const server = bun!.serve({
		...options,
		hostname: "127.0.0.1",
		port: 0,
		development: false,
		error: () => new Response(null, { status: 500 }),
	});
	try {
		await run(server.url.origin);
	} finally {
		await server.stop(true);
	}
};

// On Node, Hono's adapter stands in for a framework that passes routes a Fetch
// `Request`, such as Next.js or Astro. An app served by Node directly needs no
// adapter: it uses `@better-rest/server/node`.
export const withFetchServer = (
	handler: FetchHandler,
	run: (url: string) => Promise<void>,
) =>
	bun
		? withBunServer({ fetch: handler }, run)
		: withHttpServer(
				getRequestListener(handler, { overrideGlobalObjects: false }),
				run,
			);

type ServeOptions = {
	handleOptions?: CatchAllHandleOptions;
	// Reads the request body before better-rest, as a body parser does.
	readBody?: boolean;
};

type Serve = (
	routes: RuntimeImplementationTree,
	options: ServeOptions,
	run: (url: string) => Promise<void>,
) => Promise<void>;

const serveFetch: Serve = (routes, options, run) => {
	const handler = createCatchAllHandler(routes);
	return withFetchServer(async (request) => {
		if (options.readBody) await request.text();
		return (
			(await handler(request, options.handleOptions)).response ??
			new Response("unmatched", { status: 404 })
		);
	}, run);
};

const serveNode: Serve = (routes, options, run) => {
	const handler = node.createCatchAllHandler(routes);
	return withHttpServer(async (req, res) => {
		try {
			if (options.readBody) await consume(req);
			if (!(await handler(req, res, options.handleOptions)).matched) {
				res.statusCode = 404;
				res.end("unmatched");
			}
		} catch {
			fail(res);
		}
	}, run);
};

// The APIs every route case runs on, which must handle it the same way. The
// suite runs on Node and on Bun, which serves both.
export const runtimes = [
	{ name: `${runtime} fetch`, serve: serveFetch },
	{ name: `${runtime} node:http`, serve: serveNode },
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
