import { cors } from "@better-rest/server/cors";
import { respond, route } from "@better-rest/server";
import { runtimes } from "./runtimes.ts";

const app = "https://app.example.com";
const other = "https://other.example";

describe.each(runtimes)("$name cors()", ({ serve }) => {
	const handler = vi.fn(() =>
		respond({ ok: true }, { headers: { vary: "accept" } }),
	);
	const routes = {
		get: route.get("/").handler(handler),
		update: route.put("/").handler(handler),
	};
	const preflight = (url: string, origin: string) =>
		fetch(url, {
			method: "OPTIONS",
			headers: {
				origin,
				"access-control-request-method": "PUT",
				"access-control-request-headers": "content-type,x-trace-id",
			},
		});
	const list = (response: Response, name: string) =>
		response.headers.get(name)?.toLowerCase().split(/, ?/) ?? [];

	beforeEach(() => {
		handler.mockClear();
	});

	it("lets only the listed origins read responses and send cookies", async () => {
		const middleware = [cors({ origin: [app], credentials: true })];
		await serve(routes, { middleware }, async (url) => {
			const allowed = await fetch(url, { headers: { origin: app } });
			expect(await allowed.json()).toEqual({ ok: true });
			expect(allowed.headers.get("access-control-allow-origin")).toBe(app);
			expect(allowed.headers.get("access-control-allow-credentials")).toBe(
				"true",
			);

			for (const origin of [other, "null", `${app}.evil.example`]) {
				const refused = await fetch(url, { headers: { origin } });
				expect(refused.headers.has("access-control-allow-origin")).toBe(false);
				expect(refused.headers.has("access-control-allow-credentials")).toBe(
					false,
				);
				// A cache must not send this response to an allowed origin.
				expect(list(refused, "vary")).toEqual(["accept", "origin"]);
			}
		});
	});

	it("answers preflights without the route", async () => {
		const middleware = [cors({ origin: [app], credentials: true })];
		await serve(routes, { middleware }, async (url) => {
			const allowed = await preflight(url, app);
			expect(allowed.status).toBe(204);
			expect(allowed.headers.get("access-control-allow-origin")).toBe(app);
			expect(allowed.headers.get("access-control-allow-credentials")).toBe(
				"true",
			);
			expect(list(allowed, "access-control-allow-methods")).toContain("put");
			expect(list(allowed, "access-control-allow-headers")).toEqual([
				"content-type",
				"x-trace-id",
			]);

			const refused = await preflight(url, other);
			expect(refused.headers.has("access-control-allow-origin")).toBe(false);
		});
		expect(handler).not.toHaveBeenCalled();
	});

	it("lets every origin read responses without cookies", async () => {
		const middleware = [cors()];
		await serve(routes, { middleware }, async (url) => {
			for (const response of [
				await fetch(url, { headers: { origin: other } }),
				await preflight(url, other),
			]) {
				expect(response.headers.get("access-control-allow-origin")).toBe("*");
				expect(response.headers.has("access-control-allow-credentials")).toBe(
					false,
				);
			}
		});
	});

	it("lets a function decide on the origin", async () => {
		const origin = async (value: string) => value.endsWith(".example.com");
		await serve(routes, { middleware: [cors({ origin })] }, async (url) => {
			const allowed = await fetch(url, { headers: { origin: app } });
			expect(allowed.headers.get("access-control-allow-origin")).toBe(app);
			const refused = await fetch(url, { headers: { origin: other } });
			expect(refused.headers.has("access-control-allow-origin")).toBe(false);
		});
	});

	it("sends the listed methods, headers and max age", async () => {
		const middleware = [
			cors({
				allowMethods: ["GET"],
				allowHeaders: ["authorization"],
				exposeHeaders: ["x-total"],
				maxAge: 600,
			}),
		];
		await serve(routes, { middleware }, async (url) => {
			const answer = await preflight(url, app);
			expect(list(answer, "access-control-allow-methods")).toEqual(["get"]);
			expect(list(answer, "access-control-allow-headers")).toEqual([
				"authorization",
			]);
			expect(answer.headers.get("access-control-max-age")).toBe("600");
			const response = await fetch(url, { headers: { origin: app } });
			expect(list(response, "access-control-expose-headers")).toEqual([
				"x-total",
			]);
		});
	});
});

it("throws for credentials with every origin", () => {
	expect(() => cors({ origin: "*", credentials: true })).toThrow();
});
