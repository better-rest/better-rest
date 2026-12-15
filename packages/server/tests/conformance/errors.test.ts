import { respond, route, routeError, type } from "@better-rest/server";
import { invalid, postJson, runtimes } from "./runtimes.ts";

describe.each(runtimes)("$name error conformance", ({ serve }) => {
	it("runs interceptors around matched routes, sending route errors and rejecting with others", async () => {
		const failure = new Error("handler failed");
		const Gone = routeError("GONE", { status: 410 });
		const routes = {
			fail: route.get("/fail").handler((): string => {
				throw failure;
			}),
			gone: route
				.get("/gone")
				.error(Gone)
				.handler((): string => {
					throw new Gone();
				}),
		};
		const reported: unknown[] = [];
		await serve(routes, { reported }, async (url) => {
			expect((await fetch(`${url}/gone`)).status).toBe(410);
			// The handler rejects, for the framework's error handling.
			expect((await fetch(`${url}/fail`)).status).toBe(500);
			expect((await fetch(`${url}/missing`)).status).toBe(404);
		});
		expect(reported).toEqual([expect.any(Gone), failure]);
	});

	it("sends built-in errors as JSON error responses", async () => {
		const routes = {
			request: route
				.post("/invalid-request")
				.body(invalid)
				.response({ status: 204 })
				.handler(() => respond(undefined, { status: 204 })),
			response: route
				.get("/invalid-response")
				.response(invalid)
				.handler(() => respond("unchecked")),
		};
		await serve(routes, {}, async (url) => {
			const request = await postJson(`${url}/invalid-request`, {});
			expect(request.status).toBe(400);
			expect(await request.json()).toEqual({
				code: "REQUEST_VALIDATION_FAILED",
				message: expect.any(String),
				data: {
					body: [{ message: "invalid value" }],
					query: [],
					params: [],
					headers: [],
				},
			});
			const malformed = await fetch(`${url}/invalid-request`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{",
			});
			expect(malformed.status).toBe(400);
			expect(await malformed.json()).toEqual({
				code: "MALFORMED_REQUEST_BODY",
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
