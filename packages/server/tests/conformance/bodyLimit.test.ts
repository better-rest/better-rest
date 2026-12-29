import { route, type } from "@better-rest/server";
import { bodyLimit } from "@better-rest/server/body-limit";
import { postJson, runtimes } from "./runtimes.ts";

// A stream has no `content-length`, so it's sent chunked.
const postChunks = (url: string, chunks: string[]) =>
	fetch(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: new ReadableStream({
			start: (controller) => {
				for (const chunk of chunks) {
					controller.enqueue(new TextEncoder().encode(chunk));
				}
				controller.close();
			},
		}),
		duplex: "half",
	} as RequestInit);

describe.each(runtimes)("$name bodyLimit()", ({ serve }) => {
	const handler = vi.fn(({ body }: { body: unknown }) => body);
	const routes = {
		echo: route.post("/").body(type<unknown>()).handler(handler),
	};

	it("limits bodies with and without a declared length", async () => {
		const middleware = [bodyLimit({ maxSize: 10 })];
		await serve(routes, { middleware }, async (url) => {
			const echo = url;
			expect(await (await postJson(echo, "12345678")).json()).toBe("12345678");
			expect(await (await postChunks(echo, ['"1234', '5678"'])).json()).toBe(
				"12345678",
			);
			expect(handler).toHaveBeenCalledTimes(2);

			expect((await postJson(echo, "123456789")).status).toBe(413);
			const refused = await postChunks(echo, ['"1234', '56789"']);
			expect(refused.status).toBe(413);
			expect(await refused.json()).toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
			expect(handler).toHaveBeenCalledTimes(2);
			// The connection still works.
			expect((await postJson(echo, 1)).status).toBe(200);
		});
	});
});

it("throws for a size that would limit nothing", () => {
	expect(() => bodyLimit({ maxSize: Number(undefined) })).toThrow();
});
