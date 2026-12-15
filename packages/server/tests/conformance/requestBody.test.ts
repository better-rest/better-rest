import { bodyCodec, respond, route, type } from "@better-rest/server";
import { postJson, runtimes } from "./runtimes.ts";

describe.each(runtimes)("$name request body conformance", ({ serve }) => {
	it("rejects a request body content type the route does not declare", async () => {
		const handler = vi.fn(() => respond(undefined, { status: 204 }));
		const routes = {
			echo: route.post("/echo").body(type<{ name: string }>()).handler(handler),
		};
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/echo`, {
				method: "POST",
				headers: { "content-type": "text/plain" },
				body: "Ada",
			});
			expect(response.status).toBe(415);
			expect(await response.json()).toEqual({
				code: "UNSUPPORTED_MEDIA_TYPE",
				message: expect.any(String),
			});
			expect(handler).not.toHaveBeenCalled();
		});
	});

	it("ignores the request body of routes without a body schema", async () => {
		const handler = vi.fn(() => respond(undefined, { status: 204 }));
		const routes = { ping: route.post("/ping").handler(handler) };
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/ping`, {
				method: "POST",
				headers: { "content-type": "text/plain" },
				body: "Ada",
			});
			expect(response.status).toBe(204);
			expect(handler).toHaveBeenCalledWith(
				expect.objectContaining({ body: undefined }),
			);
		});
	});

	it("decodes request bodies with the default codecs", async () => {
		const describeBody = async (body: unknown) => {
			if (body instanceof FormData)
				return Promise.all(
					[...body].map(async ([name, value]) =>
						typeof value === "string"
							? [name, value]
							: [name, value.name, await value.text()],
					),
				);
			if (body instanceof URLSearchParams) return [...body];
			if (body instanceof Blob) return [body.type, await body.text()];
			return body;
		};
		const routes = {
			decode: route
				.post("/decode")
				.headers(
					type<{
						"content-type":
							| "application/json"
							| "application/x-www-form-urlencoded"
							| "multipart/form-data"
							| "text/plain"
							| "application/octet-stream";
					}>(),
				)
				.body(type<unknown>())
				.handler(({ body }) => describeBody(body)),
		};
		await serve(routes, {}, async (url) => {
			const decode = async (body: string | FormData, contentType?: string) => {
				const response = await fetch(`${url}/decode`, {
					method: "POST",
					headers: contentType ? { "content-type": contentType } : {},
					body,
				});
				return response.json();
			};
			const form = new FormData();
			form.set("name", "Ada");
			form.set("file", new Blob(["hi"]), "a.txt");
			expect(await decode('{"a":1}', "application/json")).toEqual({ a: 1 });
			expect(
				await decode("a=1&b=2", "application/x-www-form-urlencoded"),
			).toEqual([
				["a", "1"],
				["b", "2"],
			]);
			expect(await decode(form)).toEqual([
				["name", "Ada"],
				["file", "a.txt", "hi"],
			]);
			expect(await decode("\uFEFFAda", "text/plain")).toBe("Ada");
			expect(await decode("raw", "application/octet-stream")).toEqual([
				"application/octet-stream",
				"raw",
			]);
		});
	});

	it("uses a parsed body instead of reading the request body", async () => {
		const routes = {
			echo: route
				.post("/echo")
				.body(type<string>())
				.handler(({ body }) => body),
		};
		await serve(routes, { handleOptions: { body: "parsed" } }, async (url) => {
			const response = await postJson(`${url}/echo`, "raw");
			expect(await response.json()).toBe("parsed");
		});
		// A framework without a body parser leaves its parsed body undefined.
		await serve(routes, { handleOptions: { body: undefined } }, async (url) => {
			const response = await postJson(`${url}/echo`, "raw");
			expect(await response.json()).toBe("raw");
		});
	});

	it("reads chunked request bodies without a content length", async () => {
		const routes = {
			echo: route
				.post("/echo")
				.body(type<{ name: string }>())
				.handler(({ body }) => body.name),
		};
		await serve(routes, {}, async (url) => {
			const encoder = new TextEncoder();
			const response = await fetch(`${url}/echo`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: ReadableStream.from([
					encoder.encode('{"name":'),
					encoder.encode('"Ada"}'),
				]),
				duplex: "half",
			} as RequestInit & { duplex: "half" });
			expect(await response.json()).toBe("Ada");
		});
	});

	it("rejects a body a codec reads twice as malformed", async () => {
		const bodyCodecs = [
			bodyCodec("text/plain", {
				deserialize: async (body) => {
					await body.text();
					return body.text();
				},
			}),
		];
		const routes = {
			echo: route
				.post("/echo")
				.headers(type<{ "content-type": "text/plain" }>())
				.body(type<string>())
				.handler(({ body }) => body),
		};
		await serve(routes, { bodyCodecs }, async (url) => {
			const response = await fetch(`${url}/echo`, {
				method: "POST",
				headers: { "content-type": "text/plain" },
				body: "Ada",
			});
			expect(response.status).toBe(400);
		});
	});

	it("passes the incoming body and received headers to custom codecs", async () => {
		const bodyCodecs = [
			bodyCodec("text/csv", {
				deserialize: async (body, headers) => ({
					text: await body.text(),
					contentType: headers["content-type"],
				}),
			}),
			bodyCodec("application/x-ndjson", {
				deserialize: async (body) => new Response(body.body).text(),
			}),
		];
		const routes = {
			csv: route
				.post("/csv")
				.headers(type<{ "content-type": "text/csv" }>())
				.body(type<{ text: string; contentType: string }>())
				.handler(({ body }) => body),
			ndjson: route
				.post("/ndjson")
				.headers(type<{ "content-type": "application/x-ndjson" }>())
				.body(type<string>())
				.handler(({ body }) => body),
		};
		await serve(routes, { bodyCodecs }, async (url) => {
			const csv = await fetch(`${url}/csv`, {
				method: "POST",
				headers: { "content-type": "text/csv; header=present" },
				body: "a,b",
			});
			expect(await csv.json()).toEqual({
				text: "a,b",
				contentType: "text/csv; header=present",
			});
			const ndjson = await fetch(`${url}/ndjson`, {
				method: "POST",
				headers: { "content-type": "application/x-ndjson" },
				body: '{"a":1}\n',
			});
			expect(await ndjson.json()).toBe('{"a":1}\n');
		});
	});

	it("rejects a request whose body was read before the route without a parsed body", async () => {
		const routes = {
			echo: route
				.post("/echo")
				.body(type<string>())
				.handler(({ body }) => body),
		};
		await serve(routes, { readBody: true }, async (url) => {
			// The handler promise rejects, which the host turns into a 500,
			// instead of a malformed body response.
			const response = await postJson(`${url}/echo`, "raw");
			expect(response.status).toBe(500);
		});
	});
});
