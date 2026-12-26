import { noBody, respond, route, routeError, type } from "@better-rest/server";
import { runtimes } from "./runtimes.ts";

describe.each(runtimes)("$name response conformance", ({ name, serve }) => {
	it("sends bodiless responses without a body", async () => {
		const routes = {
			inferred: route
				.delete("/inferred")
				.handler(() => respond(undefined, { status: 204 })),
			declared: route
				.delete("/declared")
				.response(noBody())
				.handler(() => {}),
		};
		await serve(routes, {}, async (url) => {
			for (const path of ["inferred", "declared"]) {
				const response = await fetch(`${url}/${path}`, {
					method: "DELETE",
				});
				expect(response.status).toBe(204);
				expect(await response.text()).toBe("");
			}
		});
	});

	it("fails instead of sending a 204 with a body", async () => {
		const status: number = 204;
		const invalid = route
			.get("/invalid")
			.handler(() => respond({ id: "1" }, { status }));
		await serve({ invalid }, {}, async (url) => {
			expect((await fetch(`${url}/invalid`)).status).toBe(500);
		});
	});

	it("serves the same static response to every request", async () => {
		const routes = {
			robots: route.get("/robots.txt").static(
				respond("User-agent: *", {
					headers: {
						"content-type": "text/plain",
						"cache-control": "max-age=60",
					},
				}),
			),
			legacy: route
				.get("/legacy.txt")
				.static(
					new Response("legacy", { headers: { "content-type": "text/plain" } }),
				),
		};
		await serve(routes, {}, async (url) => {
			for (let index = 0; index < 2; index += 1) {
				const response = await fetch(`${url}/robots.txt`);
				expect(response.headers.get("cache-control")).toBe("max-age=60");
				expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
				expect(await response.text()).toBe("User-agent: *");
				const raw = await fetch(`${url}/legacy.txt`);
				expect(raw.headers.get("content-type")).toBe("text/plain");
				expect(await raw.text()).toBe("legacy");
			}
		});
	});

	it("answers HEAD requests to GET routes with the GET status and headers, without a body", async () => {
		let streamed = false;
		const routes = {
			post: route
				.get("/posts/:id")
				.handler(({ params }) =>
					respond({ id: params.id }, { headers: { etag: '"1"' } }),
				),
			events: route.get("/events").handler(async function* () {
				streamed = true;
				yield 1;
			}),
		};
		await serve(routes, {}, async (url) => {
			const head = await fetch(`${url}/posts/1`, { method: "HEAD" });
			expect(head.status).toBe(200);
			expect(head.headers.get("etag")).toBe('"1"');
			// Bun adds a charset.
			const get = await fetch(`${url}/posts/1`);
			expect(head.headers.get("content-type")).toBe(
				get.headers.get("content-type"),
			);
			expect(await head.text()).toBe("");
			// The generator of a stream body never runs, unless the host starts it.
			const events = await fetch(`${url}/events`, { method: "HEAD" });
			expect(await events.text()).toBe("");
			if (name !== "Node fetch") expect(streamed).toBe(false);
		});
	});

	it("serializes FormData response bodies", async () => {
		const routes = {
			form: route.get("/form").handler(() => {
				const body = new FormData();
				body.set("name", "Ada");
				return respond(body);
			}),
		};
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/form`);
			expect((await response.formData()).get("name")).toBe("Ada");
		});
	});

	it("sends binary bodies and forms as they are, with a default content type", async () => {
		const file = new Blob(["data"], { type: "image/png" });
		const json = new Blob(['{"a":1}'], { type: "application/json" });
		const form = new URLSearchParams({ a: "1" });
		const routes = {
			file: route.get("/file").handler(() => file),
			json: route.get("/json").handler(() => json),
			bytes: route
				.get("/bytes")
				.handler(() => new TextEncoder().encode("data")),
			stream: route.get("/stream").handler(() => file.stream()),
			form: route.get("/form").handler(() => form),
		};
		await serve(routes, {}, async (url) => {
			for (const [path, contentType, body] of [
				["file", "image/png", "data"],
				["json", "application/json", '{"a":1}'],
				["bytes", "application/octet-stream", "data"],
				["stream", "application/octet-stream", "data"],
				["form", "application/x-www-form-urlencoded", "a=1"],
			]) {
				const response = await fetch(`${url}/${path}`);
				expect(response.headers.get("content-type")).toBe(contentType);
				expect(await response.text()).toBe(body);
			}
		});
	});

	it("sends text bodies with characters outside ASCII intact", async () => {
		const text = "Hyvää päivää ✓";
		const routes = {
			json: route.get("/json").handler(() => ({ text })),
			text: route
				.get("/text")
				.handler(() =>
					respond(text, { headers: { "content-type": "text/plain" } }),
				),
			static: route
				.get("/static")
				.static(respond(text, { headers: { "content-type": "text/plain" } })),
		};
		await serve(routes, {}, async (url) => {
			expect(await (await fetch(`${url}/json`)).json()).toEqual({ text });
			expect(await (await fetch(`${url}/text`)).text()).toBe(text);
			expect(await (await fetch(`${url}/static`)).text()).toBe(text);
		});
	});

	it("sends each cookie of a response or an error as its own set-cookie header", async () => {
		const Expired = routeError("SESSION_EXPIRED", { status: 401 });
		const cookies = ["session=abc; HttpOnly", "theme=dark"];
		const routes = {
			inferred: route
				.get("/inferred")
				.handler(({ respond }) => respond("ok", { cookies })),
			defined: route
				.get("/defined")
				.response(type<string>())
				.use(async ({ next }) => {
					const response = await next();
					return {
						...response,
						cookies: [...(response.cookies ?? []), "seen=1"],
					};
				})
				.handler(({ respond }) => respond("ok", { cookies })),
			expired: route
				.get("/expired")
				.error(Expired)
				.handler(({ errors }): string => {
					throw errors.SESSION_EXPIRED({ cookies: ["session=; Max-Age=0"] });
				}),
		};
		await serve(routes, {}, async (url) => {
			const read = async (path: string) =>
				(await fetch(`${url}${path}`)).headers.getSetCookie();
			expect(await read("/inferred")).toEqual(cookies);
			expect(await read("/defined")).toEqual([...cookies, "seen=1"]);
			expect(await read("/expired")).toEqual(["session=; Max-Age=0"]);
		});
	});

	it("sends a returned Response with the changes middleware makes", async () => {
		const withRequestId = route.use(async ({ next }) => {
			const response = await next({ context: { format: "xml" } });
			return {
				...response,
				headers: { ...response.headers, "x-request-id": "1" },
			};
		});
		const routes = {
			redirect: withRequestId
				.get("/redirect")
				.handler(() => Response.redirect("https://example.com/next", 302)),
			legacy: withRequestId.get("/legacy").handler(({ context }) => {
				const headers = new Headers({ "content-type": "application/xml" });
				headers.append("set-cookie", "a=1");
				headers.append("set-cookie", "b=2");
				return new Response(`<${context.format} />`, {
					status: 202,
					headers,
				});
			}),
		};
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/legacy`);
			expect(response.status).toBe(202);
			expect(response.headers.get("content-type")).toBe("application/xml");
			expect(response.headers.get("x-request-id")).toBe("1");
			expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
			expect(await response.text()).toBe("<xml />");
			const redirect = await fetch(`${url}/redirect`, { redirect: "manual" });
			expect(redirect.status).toBe(302);
			expect(redirect.headers.get("location")).toBe("https://example.com/next");
			expect(redirect.headers.get("x-request-id")).toBe("1");
		});
	});

	it("sends the content type a handler sets", async () => {
		const routes = {
			text: route
				.get("/text")
				.handler(() =>
					respond("hello", { headers: { "content-type": "text/plain" } }),
				),
		};
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/text`);
			// Some runtimes add a charset.
			expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
			expect(await response.text()).toBe("hello");
		});
	});
});
