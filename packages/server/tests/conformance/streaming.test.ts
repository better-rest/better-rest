import { respond, route, sse } from "@better-rest/server";
import { z } from "zod";
import { runtimes } from "./runtimes.ts";

const signal = () => {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => (resolve = done));
	return { promise, resolve };
};

describe.each(runtimes)("$name streaming conformance", ({ serve }) => {
	it("streams server-sent events", async () => {
		const routes = {
			events: route.get("/events").handler(async function* () {
				yield 1;
				yield 2;
			}),
		};
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/events`);
			expect(response.headers.get("content-type")).toMatch(
				/^text\/event-stream/,
			);
			const text = await response.text();
			expect(text).toContain("data: 1\n\n");
			expect(text).toContain("data: 2\n\n");
		});
	});

	it("ends a stream whose chunk fails validation without delivering it", async () => {
		const routes = {
			events: route
				.get("/invalid-events")
				.response(sse(z.email()))
				.handler(() =>
					respond(
						(async function* () {
							yield "unchecked";
						})(),
					),
				),
		};
		await serve(routes, {}, async (url) => {
			// Runtimes differ in whether status and headers are already committed
			// or the connection closes, but none may deliver the invalid event.
			const text = await fetch(`${url}/invalid-events`)
				.then((response) => response.text())
				.catch(() => "");
			expect(text).not.toContain("unchecked");
		});
	});

	it("streams binary response bodies", async () => {
		const routes = {
			bytes: route.get("/bytes").handler(() =>
				respond(
					(async function* () {
						yield new TextEncoder().encode("A");
						yield new TextEncoder().encode("B");
					})(),
					{ headers: { "content-type": "application/octet-stream" } },
				),
			),
		};
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/bytes`);
			expect(await response.text()).toBe("AB");
		});
	});

	it("aborts the request signal when the client disconnects", async () => {
		const { promise: started, resolve: start } = signal();
		const { promise: aborted, resolve: abort } = signal();
		const routes = {
			wait: route.get("/wait").handler(async ({ request }) => {
				request.signal.addEventListener("abort", abort);
				start();
				await aborted;
			}),
		};
		await serve(routes, {}, async (url) => {
			const controller = new AbortController();
			const response = fetch(`${url}/wait`, { signal: controller.signal });
			await started;
			controller.abort();
			await expect(response).rejects.toThrow();
			await aborted;
		});
	});

	it("ends a stream's generator when the client disconnects", async () => {
		const { promise: ended, resolve: end } = signal();
		const routes = {
			ticks: route.get("/ticks").handler(async function* () {
				try {
					for (let tick = 0; ; tick += 1) {
						yield tick;
						await new Promise((resolve) => setTimeout(resolve, 5));
					}
				} finally {
					end();
				}
			}),
		};
		await serve(routes, {}, async (url) => {
			const controller = new AbortController();
			const response = await fetch(`${url}/ticks`, {
				signal: controller.signal,
			});
			await response.body!.getReader().read();
			controller.abort();
			await ended;
		});
	});

	it("cancels an idle body stream when the client disconnects", async () => {
		const { promise: cancelled, resolve: cancel } = signal();
		const body = new ReadableStream({
			start: (controller) => controller.enqueue(new Uint8Array(1)),
			cancel,
		});
		const routes = { idle: route.get("/idle").handler(() => body) };
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/idle`);
			await response.body!.cancel();
			await cancelled;
		});
	});

	it("closes the connection when a stream fails after the response started", async () => {
		const routes = {
			events: route.get("/failing-events").handler(async function* () {
				yield 1;
				throw new Error("stream failed");
			}),
		};
		await serve(routes, {}, async (url) => {
			// Bun closes it before the headers when the stream fails right away.
			await expect(
				fetch(`${url}/failing-events`).then((response) => response.text()),
			).rejects.toThrow();
		});
	});
});
