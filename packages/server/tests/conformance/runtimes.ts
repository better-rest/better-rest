import type { StandardSchemaV1 } from "@better-rest/core/standard-schema";
import {
	createCatchAllHandler,
	onError,
	type BodyCodec,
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
import { pipeline } from "node:stream/promises";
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

// Streams in both directions, as Fetch runtimes do, so stream cases compare.
export const withFetchServer = (
	handler: (request: Request) => Response | Promise<Response>,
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
				await pipeline(response.body as AsyncIterable<Uint8Array>, res);
			} else {
				res.end();
			}
		} catch {
			fail(res);
		}
	}, run);

// Runtimes

type ServeOptions = {
	handleOptions?: CatchAllHandleOptions;
	bodyCodecs?: readonly BodyCodec[];
	/** Reads the request body before better-rest, as a body parser does. */
	readBody?: boolean;
	/** Adds the errors an `onError` interceptor receives. */
	reported?: unknown[];
};

type Serve = (
	routes: RuntimeImplementationTree,
	options: ServeOptions,
	run: (url: string) => Promise<void>,
) => Promise<void>;

const serveFetch: Serve = (routes, options, run) => {
	const handler = createCatchAllHandler(routes, {
		bodyCodecs: options.bodyCodecs,
		interceptors: options.reported && [
			onError((error) => void options.reported!.push(error)),
		],
	});
	return withFetchServer(async (request) => {
		if (options.readBody) await request.text();
		return (
			(await handler(request, options.handleOptions)).response ??
			new Response("unmatched", { status: 404 })
		);
	}, run);
};

const serveNode: Serve = (routes, options, run) => {
	const handler = node.createCatchAllHandler(routes, {
		bodyCodecs: options.bodyCodecs,
		interceptors: options.reported && [
			node.onError((error) => void options.reported!.push(error)),
		],
	});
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

/** The runtimes every route case runs on, which must handle it the same way. */
export const runtimes = [
	{ name: "fetch", serve: serveFetch },
	{ name: "node", serve: serveNode },
];

// Fixtures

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
