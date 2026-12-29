import { defineAppMiddleware, route, type } from "@better-rest/server";
import { postJson, runtimes } from "./runtimes.ts";

describe.each(runtimes)("$name request.body", ({ serve }) => {
	it("keeps what middleware and guards read for the route", async () => {
		const read: unknown[] = [];
		const logBody = defineAppMiddleware(async ({ request, next }) => {
			for await (const chunk of request.body!) read.push(chunk.byteLength);
			return next();
		});
		const echo = route
			.post("/")
			.guard(async ({ request }) => {
				read.push(await request.text());
			})
			.body(type<unknown>())
			.handler(async ({ body, request }) => [body, await request.json()]);
		await serve({ echo }, { middleware: [logBody] }, async (url) => {
			expect(await (await postJson(url, "é")).json()).toEqual(["é", "é"]);
			expect(read).toEqual([4, '"é"']);
		});
	});

	it("gives the handler the body when the route defines none", async () => {
		const routes = {
			text: route.post("/text").handler(({ request }) => request.text()),
			form: route.post("/form").handler(async ({ request }) => {
				const file = (await request.formData()).get("file") as File;
				return file.size;
			}),
			stream: route.post("/stream").handler(async ({ request }) => {
				let size = 0;
				for await (const chunk of request.body!) size += chunk.byteLength;
				return size;
			}),
			empty: route
				.get("/empty")
				.handler(async ({ request }) => [request.body, await request.text()]),
		};
		await serve(routes, {}, async (url) => {
			expect(await (await postJson(`${url}/text`, 1)).json()).toBe("1");
			const post = async (path: string, body: FormData | string) =>
				(await fetch(url + path, { method: "POST", body })).json();
			const form = new FormData();
			form.set("file", new File(["x".repeat(200_000)], "a.txt"));
			expect(await post("/form", form)).toBe(200_000);
			expect(await post("/stream", "x".repeat(200_000))).toBe(200_000);
			expect(await (await fetch(`${url}/empty`)).json()).toEqual([null, ""]);
		});
	});
});
