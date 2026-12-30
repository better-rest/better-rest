import { defineAppMiddleware, respond, route, type } from "@better-rest/server";
import { runtimes } from "./runtimes.ts";

const pass = defineAppMiddleware(({ next }) => next());

describe.each(runtimes)("$name app conformance", ({ serve }) => {
	const user = route
		.get("/users/:id")
		.params(type<{ id: string }>())
		.handler(({ params }) => params.id);

	it("serves routes under the mount path and sends ROUTE_NOT_FOUND outside it", async () => {
		const root = route.get("/").handler(() => "root");
		for (const mountPath of ["/api", "/api/"] as const) {
			await serve({ root, user }, { mountPath }, async (url) => {
				expect(await (await fetch(`${url}/api`)).json()).toBe("root");
				expect(await (await fetch(`${url}/api/users/1`)).json()).toBe("1");
				const missing = await fetch(`${url}/users/1`);
				expect(missing.status).toBe(404);
				expect(await missing.json()).toMatchObject({ code: "ROUTE_NOT_FOUND" });
			});
		}
	});

	it("seeds the context from a value or a function", async () => {
		const me = route
			.$context<{ user: string }>()
			.get("/me")
			.handler(({ context }) => context.user);
		for (const context of [
			{ user: "Ada" },
			() => ({ user: "Ada" }),
			async () => ({ user: "Ada" }),
		]) {
			await serve({ me }, { context }, async (url) => {
				expect(await (await fetch(`${url}/me`)).json()).toBe("Ada");
			});
		}
	});

	it("sends errors the routes do not handle as internal server errors", async () => {
		const failure = new Error("handler failed");
		const routes = {
			fail: route.get("/fail").handler((): string => {
				throw failure;
			}),
			failContext: route
				.$context<{ user: string }>()
				.get("/context")
				.handler(({ context }) => context.user),
		};
		const context = () => {
			throw failure;
		};
		await serve(routes, { context }, async (url) => {
			for (const path of ["fail", "context"]) {
				const response = await fetch(`${url}/${path}`);
				expect(response.status).toBe(500);
				expect(await response.json()).toMatchObject({
					code: "INTERNAL_SERVER_ERROR",
				});
			}
		});
	});

	it("sends responses the runtime can't send as internal server errors", async () => {
		const routes = {
			unsendable: route.get("/unsendable").handler(() => 1n as unknown),
			badHeader: route
				.get("/bad-header")
				.handler(() => respond("ok", { headers: { "x-name": "a\nb" } })),
			badStreamHeader: route
				.get("/bad-stream-header")
				.handler(() =>
					respond(new Blob(["ok"]), { headers: { "x-name": "a\nb" } }),
				),
		};
		await serve(routes, {}, async (url) => {
			for (const path of ["unsendable", "bad-header", "bad-stream-header"]) {
				const response = await fetch(`${url}/${path}`);
				expect(response.status).toBe(500);
				expect(await response.json()).toMatchObject({
					code: "INTERNAL_SERVER_ERROR",
				});
			}
		});
	});

	it.each([
		["without app middleware", []],
		["after app middleware returned", [pass]],
	])(
		"breaks the response when an event stream fails, %s",
		async (_name, middleware) => {
			const routes = {
				events: route.get("/events").handler(async function* () {
					yield 1;
					throw new Error("stream failed");
				}),
			};
			await serve(routes, { middleware }, async (url) => {
				// Bun closes the connection before the headers.
				await expect(
					fetch(`${url}/events`).then((response) => response.text()),
				).rejects.toThrow();
			});
		},
	);

	it("handles a stream that stops because the client left", async () => {
		// The run fails on an unhandled rejection.
		let stopped = false;
		const routes = {
			events: route.get("/events").handler(async function* () {
				try {
					yield 1;
					// Rejects after the client left, like a wait that takes the
					// request's signal.
					await new Promise((_resolve, reject) => {
						setTimeout(reject, 50, new DOMException("Aborted", "AbortError"));
					});
				} finally {
					stopped = true;
				}
			}),
		};
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/events`);
			const reader = response.body!.getReader();
			await reader.read();
			await reader.cancel();
			await vi.waitFor(() => expect(stopped).toBe(true));
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
	});

	it("handles a stream whose cleanup fails after the client left", async () => {
		// The run fails on an unhandled rejection.
		let stopped = false;
		const routes = {
			events: route.get("/events").handler(async function* () {
				try {
					for (;;) {
						yield 1;
						await new Promise((resolve) => setTimeout(resolve, 5));
					}
				} finally {
					stopped = true;
					// oxlint-disable-next-line no-unsafe-finally
					throw new Error("cleanup failed");
				}
			}),
		};
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/events`);
			const reader = response.body!.getReader();
			await reader.read();
			await reader.cancel();
			await vi.waitFor(() => expect(stopped).toBe(true));
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
	});
});
