import {
	noBody,
	respond,
	route,
	RouteError,
	routeError,
	type,
	type RouteErrorOptions,
} from "@better-rest/server";
import { invalid, postJson, runtimes } from "./runtimes.ts";

describe.each(runtimes)("$name error conformance", ({ serve }) => {
	it("sends built-in errors as JSON error responses", async () => {
		const routes = {
			request: route
				.post("/invalid-request")
				.body(invalid)
				.response(noBody())
				.handler(() => respond(undefined, { status: 204 })),
			response: route
				.get("/invalid-response")
				.response(invalid)
				.handler(() => respond("unchecked")),
		};
		await serve(routes, {}, async (url) => {
			const request = await postJson(`${url}/invalid-request`, {});
			expect(request.status).toBe(400);
			// The issues can hold the input, so they aren't sent.
			expect(await request.json()).toEqual({
				code: "BAD_REQUEST",
				message: expect.any(String),
			});
			const malformed = await fetch(`${url}/invalid-request`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{",
			});
			expect(malformed.status).toBe(400);
			expect(await malformed.json()).toEqual({
				code: "BAD_REQUEST",
				message: expect.any(String),
			});
			const response = await fetch(`${url}/invalid-response`);
			expect(response.status).toBe(500);
			expect(await response.json()).toEqual({
				code: "INTERNAL_SERVER_ERROR",
				message: expect.any(String),
			});
		});
	});

	it("sends the RouteError or Response that onError returns, or the RouteError it throws, instead", async () => {
		const Conflict = routeError("CONFLICT", { status: 409 });
		const reported: unknown[] = [];
		const routes = {
			mapped: route.get("/mapped").handler((): string => {
				throw new RangeError("duplicate key");
			}),
			thrown: route.get("/thrown").handler((): string => {
				throw new URIError("not allowed");
			}),
			failing: route.get("/failing").handler((): string => {
				throw new SyntaxError("onError fails");
			}),
		};
		await serve(
			routes,
			{
				onError: (error, { route }) => {
					reported.push(error);
					if (error instanceof RangeError) {
						return new Conflict({ cause: error });
					}
					if (error instanceof URIError) throw new Conflict();
					if (error instanceof SyntaxError) throw new Error("bug in onError");
					if (!route) return new Response("Not here", { status: 404 });
				},
			},
			async (url) => {
				const mapped = await fetch(`${url}/mapped`);
				expect(mapped.status).toBe(409);
				expect(await mapped.json()).toMatchObject({ code: "CONFLICT" });
				expect((await fetch(`${url}/thrown`)).status).toBe(409);
				const missing = await fetch(`${url}/missing`);
				expect(missing.status).toBe(404);
				expect(await missing.text()).toBe("Not here");
				expect((await fetch(`${url}/failing`)).status).toBe(500);
			},
		);
		expect(reported).toHaveLength(4);
	});

	it("sends HEAD errors without a body", async () => {
		const fail = route.get("/fail").handler((): string => {
			throw new Error("handler failed");
		});
		await serve({ fail }, {}, async (url) => {
			for (const [path, status] of [
				["/fail", 500],
				["/missing", 404],
			] as const) {
				const response = await fetch(`${url}${path}`, { method: "HEAD" });
				expect(response.status).toBe(status);
				expect(await response.text()).toBe("");
			}
		});
	});

	it("sends errors the runtime can't send as internal server errors", async () => {
		const fail = (options: RouteErrorOptions) => (): string => {
			throw new RouteError("FAILED", options);
		};
		const routes = {
			header: route
				.get("/header")
				.handler(fail({ headers: { "x-name": "✓" } })),
			cookie: route.get("/cookie").handler(fail({ cookies: ["name=✓"] })),
			status: route.get("/status").handler(fail({ status: 0 })),
			data: route.get("/data").handler(fail({ data: 1n })),
		};
		await serve(routes, {}, async (url) => {
			for (const path of ["/header", "/cookie", "/status", "/data"]) {
				const response = await fetch(`${url}${path}`);
				expect(response.status).toBe(500);
				expect(await response.json()).toMatchObject({
					code: "INTERNAL_SERVER_ERROR",
				});
			}
		});
	});

	it("sends thrown declared errors with their status, headers and data", async () => {
		const RateLimited = routeError("RATE_LIMITED", {
			status: 429,
			message: "Slow down",
			data: type<{ limit: number }>(),
			headers: type<{ "retry-after": number }>(),
		});
		const routes = {
			limited: route
				.get("/limited")
				.error(RateLimited)
				.handler((): string => {
					throw new RateLimited({
						data: { limit: 10 },
						headers: { "retry-after": 30 },
					});
				}),
		};
		await serve(routes, {}, async (url) => {
			const response = await fetch(`${url}/limited`);
			expect(response.status).toBe(429);
			expect(response.headers.get("retry-after")).toBe("30");
			expect(response.headers.get("content-type")).toMatch(
				/^application\/json/,
			);
			expect(await response.json()).toEqual({
				code: "RATE_LIMITED",
				message: "Slow down",
				data: { limit: 10 },
			});
		});
	});
});
