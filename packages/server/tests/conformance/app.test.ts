import {
	defineAppMiddleware,
	respond,
	route,
	routeError,
	type,
} from "@better-rest/server";
import { invalid, runtimes } from "./runtimes.ts";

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
		const onError = vi.fn();
		await serve(routes, { context, onError }, async (url) => {
			for (const path of ["fail", "context"]) {
				const response = await fetch(`${url}/${path}`);
				expect(response.status).toBe(500);
				expect(await response.json()).toMatchObject({
					code: "INTERNAL_SERVER_ERROR",
				});
			}
		});
	});

	it("reports every error once with onError, as it was thrown", async () => {
		const failure = new Error("handler failed");
		const reported: unknown[] = [];
		const onError = (error: unknown) => {
			reported.push(error);
		};
		const Gone = routeError("GONE", { status: 410 });
		const routes = {
			fail: route.get("/fail").handler((): string => {
				throw failure;
			}),
			unread: route
				.post("/unread")
				.body(invalid)
				.handler(() => "ok"),
			unsendable: route.get("/unsendable").handler(() => 1n as unknown),
			badHeader: route
				.get("/bad-header")
				.handler(() => respond("ok", { headers: { "x-name": "a\nb" } })),
			badStreamHeader: route
				.get("/bad-stream-header")
				.handler(() =>
					respond(new Blob(["ok"]), { headers: { "x-name": "a\nb" } }),
				),
			invalid: route
				.get("/invalid")
				.response(invalid)
				.handler(() => respond("unchecked")),
			gone: route
				.get("/gone")
				.error(Gone)
				.handler((): string => {
					throw new Gone();
				}),
		};
		await serve(routes, { onError }, async (url) => {
			const response = await fetch(`${url}/fail`);
			expect(response.status).toBe(500);
			expect(await response.json()).toMatchObject({
				code: "INTERNAL_SERVER_ERROR",
			});
			expect((await fetch(`${url}/unread`, { method: "POST" })).status).toBe(
				400,
			);
			expect((await fetch(`${url}/unsendable`)).status).toBe(500);
			for (const path of ["bad-header", "bad-stream-header"]) {
				const badHeader = await fetch(`${url}/${path}`);
				expect(await badHeader.json()).toMatchObject({
					code: "INTERNAL_SERVER_ERROR",
				});
			}
			expect((await fetch(`${url}/invalid`)).status).toBe(500);
			expect((await fetch(`${url}/gone`)).status).toBe(410);
			expect((await fetch(`${url}/missing`)).status).toBe(404);
		});
		expect(reported).toEqual([
			failure,
			expect.objectContaining({ code: "BAD_REQUEST" }),
			expect.any(Error),
			expect.any(Error),
			expect.any(Error),
			expect.objectContaining({
				code: "INTERNAL_SERVER_ERROR",
				cause: { body: [{ message: "invalid value" }], headers: [] },
			}),
			expect.any(Gone),
			expect.objectContaining({ code: "ROUTE_NOT_FOUND" }),
		]);
	});

	it.each([
		["without app middleware", []],
		["after app middleware returned", [pass]],
	])(
		"reports a server-sent event stream that fails while it streams, %s",
		async (_name, middleware) => {
			const failure = new Error("stream failed");
			const routes = {
				events: route.get("/events").handler(async function* () {
					yield 1;
					throw failure;
				}),
			};
			const reported: unknown[] = [];
			const onError = (error: unknown) => {
				reported.push(error);
			};
			await serve(routes, { onError, middleware }, async (url) => {
				await expect(
					fetch(`${url}/events`).then((response) => response.text()),
				).rejects.toThrow();
			});
			await vi.waitFor(() => expect(reported).toEqual([failure]));
		},
	);

	it("doesn't report a stream that stops because the client left", async () => {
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
		const onError = vi.fn();
		await serve(routes, { onError }, async (url) => {
			const response = await fetch(`${url}/events`);
			const reader = response.body!.getReader();
			await reader.read();
			await reader.cancel();
			await vi.waitFor(() => expect(stopped).toBe(true));
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
		expect(onError).not.toHaveBeenCalled();
	});

	it("sends the error when an async onError rejects", async () => {
		// The run fails on an unhandled rejection.
		const onError = () => Promise.reject(new Error("logger failed"));
		await serve({ user }, { onError }, async (url) => {
			expect((await fetch(`${url}/missing`)).status).toBe(404);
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
