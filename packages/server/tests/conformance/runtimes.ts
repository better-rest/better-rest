import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";
import {
	createCatchAllHandler,
	type CatchAllHandleOptions,
} from "@better-rest/server";
import * as node from "@better-rest/server/node";
import {
	createServer,
	type IncomingMessage,
	type RequestListener,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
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

// Serves Fetch handlers on Node as an adapter does. Streams in both directions,
// as Fetch runtimes do, so stream cases compare.
const withFetchAdapter = (
	handler: FetchHandler,
	run: (url: string) => Promise<void>,
) =>
	withHttpServer(async (req, res) => {
		try {
			const headers = new Headers();
			for (let index = 0; index < req.rawHeaders.length; index += 2) {
				headers.append(req.rawHeaders[index]!, req.rawHeaders[index + 1]!);
			}
			const controller = new AbortController();
			res.once("close", () => !res.writableFinished && controller.abort());
			const hasBody = req.method !== "GET" && req.method !== "HEAD";
			const response = await handler(
				new Request(`http://${req.headers.host}${req.url}`, {
					method: req.method,
					headers,
					body: hasBody
						? ReadableStream.from(req as AsyncIterable<Uint8Array>)
						: undefined,
					duplex: "half",
					signal: controller.signal,
				} as RequestInit & { duplex: "half" }),
			);
			const outgoing: Record<string, string | string[]> = Object.fromEntries(
				response.headers,
			);
			const cookies = response.headers.getSetCookie();
			if (cookies.length > 0) outgoing["set-cookie"] = cookies;
			res.writeHead(response.status, outgoing);
			if (response.body) {
				res.flushHeaders();
				await pipeline(
					Readable.fromWeb(response.body as NodeReadableStream),
					res,
				);
			} else {
				res.end();
			}
		} catch {
			fail(res);
		}
	}, run);

export const withFetchServer = (
	handler: FetchHandler,
	run: (url: string) => Promise<void>,
) =>
	bun ? withBunServer({ fetch: handler }, run) : withFetchAdapter(handler, run);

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
