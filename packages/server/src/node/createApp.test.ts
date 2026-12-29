import { form, respond, route, type } from "@better-rest/server";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import * as z from "zod";
import { createApp } from "./createApp.ts";

const serve = async (
	listener: RequestListener,
	run: (url: string) => Promise<void>,
) => {
	const server = createServer(listener);
	await new Promise<void>((resolve) =>
		server.listen(0, "127.0.0.1", () => resolve()),
	);
	try {
		await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
	} finally {
		await new Promise((resolve) => server.close(resolve));
	}
};

// Bun serves the Fetch app.
describe.skipIf("Bun" in globalThis)("Node createApp", () => {
	it("passes the arguments after the response to the context function", async () => {
		const me = route
			.$context<{ user: string }>()
			.get("/me")
			.handler(({ context }) => context.user);
		const app = createApp(
			{ me },
			{ context: (_request, user: string) => ({ user }) },
		);
		await serve(
			(req, res) => void app(req, res, "Ada"),
			async (url) => {
				expect(await (await fetch(`${url}/me`)).json()).toBe("Ada");
			},
		);
	});

	it("adds cookies and `Vary` to what a framework set, and replaces other headers", async () => {
		const get = route.get("/").handler(() =>
			respond("ok", {
				headers: { vary: "origin", "cache-control": "no-store" },
				cookies: ["a=1", "b=2"],
			}),
		);
		const app = createApp({ get });
		await serve(
			(req, res) => {
				res.setHeader("vary", "accept-language");
				res.setHeader("set-cookie", "session=1");
				res.setHeader("cache-control", "public");
				void app(req, res);
			},
			async (url) => {
				const { headers } = await fetch(url);
				expect(headers.get("vary")).toBe("accept-language, origin");
				expect(headers.getSetCookie()).toEqual(["session=1", "a=1", "b=2"]);
				expect(headers.get("cache-control")).toBe("no-store");
			},
		);
	});

	it("validates a body the framework parsed, and reads the others itself", async () => {
		const create = route
			.post("/posts")
			.body(type((value: { title: string }) => value.title.toUpperCase()))
			.handler(({ body }) => body);
		const app = createApp({ create });
		await serve(
			async (req, res) => {
				// A framework can set `body` without parsing one.
				let body = {};
				if (req.headers["x-parsed"]) {
					for await (const _chunk of req);
					body = { title: "parsed" };
				}
				await app(Object.assign(req, { body }), res);
			},
			async (url) => {
				const post = (headers: Record<string, string>) =>
					fetch(`${url}/posts`, {
						method: "POST",
						headers: { "content-type": "application/json", ...headers },
						body: '{"title":"sent"}',
					});
				expect(await (await post({ "x-parsed": "1" })).json()).toBe("PARSED");
				expect(await (await post({})).json()).toBe("SENT");
			},
		);
	});

	it("reads a single value of an array in a form the framework parsed", async () => {
		const create = route
			.post("/posts")
			.body(form(z.object({ title: z.string(), tags: z.array(z.string()) })))
			.handler(({ body }) => body);
		const app = createApp({ create });
		await serve(
			async (req, res) => {
				for await (const _chunk of req);
				const body = { title: "Hello", tags: "news" };
				await app(Object.assign(req, { body }), res);
			},
			async (url) => {
				const response = await fetch(`${url}/posts`, {
					method: "POST",
					body: new URLSearchParams("title=Hello&tags=news"),
				});
				expect(await response.json()).toEqual({
					title: "Hello",
					tags: ["news"],
				});
			},
		);
	});

	it("matches the full path when a framework strips the mount path from the URL", async () => {
		const get = route.get("/posts/:id").handler(({ params }) => params.id);
		const app = createApp({ get }, { mountPath: "/api" });
		await serve(
			(req, res) => {
				// Frameworks like Express keep the full path in `originalUrl`.
				Object.assign(req, { originalUrl: req.url, url: req.url!.slice(4) });
				void app(req, res);
			},
			async (url) => {
				expect(await (await fetch(`${url}/api/posts/1`)).json()).toBe("1");
			},
		);
	});

	it("settles when the client left before the body is read", async () => {
		const create = route
			.post("/")
			.body(type<unknown>())
			.handler(() => "ok");
		const app = createApp({ create });
		let handled: Promise<unknown> | undefined;
		await serve(
			(req, res) => {
				handled = new Promise((resolve) =>
					req.destroy().once("close", resolve),
				).then(() => app(req, res));
			},
			async (url) => {
				const request = fetch(url, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: "{}",
				});
				await expect(request).rejects.toThrow();
			},
		);
		await handled;
	});

	it("breaks a download that fails, and cancels one whose client leaves", async () => {
		let isCancelled = false;
		const routes = {
			fails: route.get("/fails").handler(
				() =>
					new ReadableStream({
						start: (controller) =>
							controller.enqueue(new TextEncoder().encode("a")),
						pull: () => Promise.reject(new Error("read failed")),
					}),
			),
			endless: route.get("/endless").handler(
				() =>
					new ReadableStream({
						start: (controller) =>
							controller.enqueue(new TextEncoder().encode("a")),
						cancel: () => {
							isCancelled = true;
						},
					}),
			),
		};
		await serve(createApp(routes), async (url) => {
			const reader = (await fetch(`${url}/endless`)).body!.getReader();
			await reader.read();
			await reader.cancel();
			await vi.waitFor(() => expect(isCancelled).toBe(true));
			const failed = fetch(`${url}/fails`).then((response) => response.text());
			await expect(failed).rejects.toThrow();
		});
	});

	it("cancels a stream returned after the client left", async () => {
		let isCancelled = false;
		const routes = {
			late: route.get("/late").handler(async ({ context }) => {
				await (context as { left: Promise<void> }).left;
				return new ReadableStream({
					cancel: () => {
						isCancelled = true;
					},
				});
			}),
		};
		const controller = new AbortController();
		const app = createApp(routes, {
			context: (_request, left: Promise<void>) => ({ left }),
		});
		await serve(
			(request, response) => {
				const left = new Promise<void>((resolve) =>
					response.once("close", resolve),
				);
				void app(request, response, left);
				controller.abort();
			},
			async (url) => {
				const { signal } = controller;
				await expect(fetch(`${url}/late`, { signal })).rejects.toThrow();
				await vi.waitFor(() => expect(isCancelled).toBe(true));
			},
		);
	});

	it("gives routes the parts of a request that Fetch has", async () => {
		const echo = route.get("/echo").handler(({ request }) => {
			const { method, url, headers } = request;
			return respond({
				method,
				url,
				sent: headers.get("X-Name"),
				missing: headers.get("constructor"),
				copied: new Headers([...headers]).get("x-name"),
			});
		});
		await serve(createApp({ echo }), async (url) => {
			const response = await fetch(`${url}/echo?a=1`, {
				headers: { "x-name": "Ada" },
			});
			expect(await response.json()).toEqual({
				method: "GET",
				url: `${url}/echo?a=1`,
				sent: "Ada",
				missing: null,
				copied: "Ada",
			});
		});
	});
});
