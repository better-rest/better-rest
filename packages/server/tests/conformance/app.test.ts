import {
	createApp,
	errorResponse,
	interceptor,
	onError,
	respond,
	route,
	routeError,
	type,
} from "@better-rest/server";
import * as node from "@better-rest/server/node";
import type { RuntimeImplementationTree } from "../../src/routing/match.ts";
import {
	invalid,
	runtime,
	withBunServer,
	withFetchServer,
	withHttpServer,
} from "./runtimes.ts";

type AppOptions = {
	mountPath?: `/${string}`;
	context?: object | (() => object | Promise<object>);
	// `cors` answers preflights and adds `access-control-allow-origin` to every
	// response, error responses included, `throw` throws before calling
	// `next`, `limit` throws a `RATE_LIMITED` route error, `route` sends the
	// matched route's path, or `none`, as `x-route`, and `notFound` sends 404
	// "custom" for unmatched requests, and `report` is an `onError` that adds
	// errors to `reported`.
	interceptors?: readonly (
		| "cors"
		| "throw"
		| "limit"
		| "route"
		| "notFound"
		| "report"
	)[];
};

const reported: unknown[] = [];
const RateLimited = routeError("RATE_LIMITED", { status: 429 });

const nextResponse = async (next: () => Response | Promise<Response>) => {
	try {
		return await next();
	} catch (error) {
		return errorResponse(error);
	}
};

const fetchInterceptors = {
	cors: interceptor(async ({ request, next }) => {
		if (request.method === "OPTIONS") {
			return new Response(null, {
				status: 204,
				headers: { "access-control-allow-origin": "*" },
			});
		}
		const response = await nextResponse(next);
		const headers = new Headers(response.headers);
		headers.set("access-control-allow-origin", "*");
		return new Response(response.body, { status: response.status, headers });
	}),
	throw: interceptor(() => {
		throw new Error("interceptor failed");
	}),
	limit: interceptor(() => {
		throw new RateLimited();
	}),
	route: interceptor(async ({ next, route }) => {
		const response = await nextResponse(next);
		const headers = new Headers(response.headers);
		headers.set("x-route", route?.path ?? "none");
		return new Response(response.body, { status: response.status, headers });
	}),
	notFound: interceptor(({ route, next }) =>
		route ? next() : new Response("custom", { status: 404 }),
	),
	report: onError((error) => void reported.push(error)),
};

const nodeInterceptors = {
	cors: node.interceptor(({ request, response, next }) => {
		response.setHeader("access-control-allow-origin", "*");
		if (request.method !== "OPTIONS") return next();
		response.writeHead(204).end();
	}),
	throw: node.interceptor(() => {
		throw new Error("interceptor failed");
	}),
	limit: node.interceptor(() => {
		throw new RateLimited();
	}),
	route: node.interceptor(({ response, next, route }) => {
		response.setHeader("x-route", route?.path ?? "none");
		return next();
	}),
	notFound: node.interceptor(({ response, route, next }) => {
		if (route) return next();
		response.writeHead(404).end("custom");
	}),
	report: node.onError((error) => void reported.push(error)),
};

type ServeApp = (
	routes: RuntimeImplementationTree,
	options: AppOptions,
	run: (url: string) => Promise<void>,
) => Promise<void>;

const createFetchApp = (
	routes: RuntimeImplementationTree,
	options: AppOptions,
) =>
	// The cases use initial context that the generic route tree type omits.
	createApp(routes, {
		mountPath: options.mountPath,
		context: options.context,
		interceptors: options.interceptors?.map((name) => fetchInterceptors[name]),
	} as never);

const serveFetchApp: ServeApp = (routes, options, run) => {
	const app = createFetchApp(routes, options);
	return withFetchServer((request) => app.fetch(request), run);
};

// Bun matches the app's `routes` with its own router.
const serveBunApp: ServeApp = (routes, options, run) =>
	withBunServer(createFetchApp(routes, options), run);

const serveNodeApp: ServeApp = (routes, options, run) =>
	withHttpServer(
		node.createApp(routes, {
			mountPath: options.mountPath,
			context: options.context,
			interceptors: options.interceptors?.map((name) => nodeInterceptors[name]),
		} as never),
		run,
	);

describe.each([
	{ name: `${runtime} fetch`, serve: serveFetchApp },
	{ name: `${runtime} node:http`, serve: serveNodeApp },
	...(runtime === "Bun" ? [{ name: "Bun routes", serve: serveBunApp }] : []),
])("$name app conformance", ({ serve }) => {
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

	it("sends an interceptor's response for unmatched requests", async () => {
		await serve({ user }, { interceptors: ["notFound"] }, async (url) => {
			const missing = await fetch(`${url}/missing`);
			expect(missing.status).toBe(404);
			expect(await missing.text()).toBe("custom");
			expect(await (await fetch(`${url}/users/1`)).json()).toBe("1");
		});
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

	it("runs interceptors before routing, around every response", async () => {
		const fail = route.get("/fail").handler((): string => {
			throw new Error("handler failed");
		});
		await serve({ user, fail }, { interceptors: ["cors"] }, async (url) => {
			const preflight = await fetch(`${url}/users/1`, { method: "OPTIONS" });
			expect(preflight.status).toBe(204);
			for (const [path, status] of [
				["users/1", 200],
				["missing", 404],
				["fail", 500],
			] as const) {
				const response = await fetch(`${url}/${path}`);
				expect(response.status).toBe(status);
				expect(response.headers.get("access-control-allow-origin")).toBe("*");
			}
			expect(await (await fetch(`${url}/users/1`)).json()).toBe("1");
		});
	});

	it("passes the matched route to interceptors, which static routes skip", async () => {
		const about = route.get("/about").static("about");
		await serve(
			{ user, about },
			{ interceptors: ["route"], mountPath: "/api" },
			async (url) => {
				for (const [path, header] of [
					["api/users/1", "/users/:id"],
					["api/missing", "none"],
					["api/about", null],
				] as const) {
					const response = await fetch(`${url}/${path}`);
					expect(response.headers.get("x-route")).toBe(header);
				}
			},
		);
	});

	it("rejects next() with every error, route errors as they are sent", async () => {
		const failure = new Error("handler failed");
		const Gone = routeError("GONE", { status: 410 });
		const routes = {
			fail: route.get("/fail").handler((): string => {
				throw failure;
			}),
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
		reported.length = 0;
		await serve(routes, { interceptors: ["report"] }, async (url) => {
			const response = await fetch(`${url}/fail`);
			expect(response.status).toBe(500);
			expect(await response.json()).toMatchObject({
				code: "INTERNAL_SERVER_ERROR",
			});
			expect((await fetch(`${url}/invalid`)).status).toBe(500);
			expect((await fetch(`${url}/gone`)).status).toBe(410);
			expect((await fetch(`${url}/missing`)).status).toBe(404);
		});
		expect(reported).toEqual([
			failure,
			expect.objectContaining({
				code: "INTERNAL_SERVER_ERROR",
				cause: { body: [{ message: "invalid value" }], headers: [] },
			}),
			expect.any(Gone),
			expect.objectContaining({ code: "ROUTE_NOT_FOUND" }),
		]);
	});

	it("sends route errors interceptors throw with their status", async () => {
		await serve({ user }, { interceptors: ["cors", "limit"] }, async (url) => {
			const response = await fetch(`${url}/users/1`);
			expect(response.status).toBe(429);
			expect(response.headers.get("access-control-allow-origin")).toBe("*");
			expect(await response.json()).toMatchObject({ code: "RATE_LIMITED" });
		});
	});

	it("reports a server-sent event stream that fails while it streams", async () => {
		const failure = new Error("stream failed");
		const routes = {
			events: route.get("/events").handler(async function* () {
				yield 1;
				throw failure;
			}),
		};
		reported.length = 0;
		await serve(routes, { interceptors: ["report"] }, async (url) => {
			await expect(
				fetch(`${url}/events`).then((response) => response.text()),
			).rejects.toThrow();
		});
		await vi.waitFor(() => expect(reported).toEqual([failure]));
	});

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
		reported.length = 0;
		await serve(routes, { interceptors: ["report"] }, async (url) => {
			const response = await fetch(`${url}/events`);
			const reader = response.body!.getReader();
			await reader.read();
			await reader.cancel();
			await vi.waitFor(() => expect(stopped).toBe(true));
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
		expect(reported).toEqual([]);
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

	it("sends errors interceptors throw as internal server errors", async () => {
		await serve({ user }, { interceptors: ["cors", "throw"] }, async (url) => {
			const response = await fetch(`${url}/users/1`);
			expect(response.status).toBe(500);
			expect(await response.json()).toMatchObject({
				code: "INTERNAL_SERVER_ERROR",
			});
		});
	});
});
