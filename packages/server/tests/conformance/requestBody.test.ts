import { createClient, form, respond, route, type } from "@better-rest/server";
import * as z from "zod";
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

	it("reads forms as typed objects, whichever way they are sent", async () => {
		const routes = {
			create: route
				.post("/create")
				.body(
					form(
						z.object({
							title: z.string(),
							views: z.coerce.number().optional(),
							tags: z.array(z.string()).optional(),
							cover: z.instanceof(File).optional(),
						}),
					),
				)
				.handler(async ({ body: { cover, ...fields } }) => ({
					...fields,
					cover: cover && [cover.name, cover.type, await cover.text()],
				})),
		};
		await serve(routes, {}, async (url) => {
			const client = createClient(routes, { origin: url });
			const cover = new File(["data"], "a.png", { type: "image/png" });
			const expected = {
				title: "Hello",
				views: 2,
				tags: ["news"],
				cover: ["a.png", "image/png", "data"],
			};
			const fields = { title: "Hello", views: 2, tags: ["news"], cover };
			expect((await client.create({ body: fields })).body).toEqual(expected);

			const formData = new FormData();
			formData.set("title", "Hello");
			formData.set("views", "2");
			formData.set("tags", "news");
			formData.set("cover", cover);
			expect((await client.create({ body: formData })).body).toEqual(expected);

			const urlencoded = await fetch(`${url}/create`, {
				method: "POST",
				body: new URLSearchParams("title=Hello&tags=news&tags=release"),
			});
			expect(await urlencoded.json()).toEqual({
				title: "Hello",
				tags: ["news", "release"],
			});

			expect((await postJson(`${url}/create`, { title: "a" })).status).toBe(
				415,
			);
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

	it("decodes request bodies by their content type", async () => {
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
			expect(await decode("Ada", "text/plain")).toBe("Ada");
			expect(await decode("raw", "application/octet-stream")).toEqual([
				"application/octet-stream",
				"raw",
			]);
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

	it("fails instead of reporting a malformed body when it was already read", async () => {
		const echo = route
			.post("/echo")
			.body(type<{ name: string }>())
			.handler(({ body }) => body);
		// Node's own request is a stream itself.
		const context = async (request: Request) => {
			for await (const _chunk of request.body ??
				(request as unknown as AsyncIterable<unknown>));
			return {};
		};
		await serve({ echo }, { context }, async (url) => {
			const response = await postJson(`${url}/echo`, { name: "Ada" });
			expect(response.status).toBe(500);
		});
	});
});
