import { route } from "@better-rest/server";
import { csrf } from "@better-rest/server/csrf";
import { runtimes } from "./runtimes.ts";

const trusted = "https://app.example.com";
const other = "https://evil.example";

describe.each(runtimes)("$name csrf()", ({ serve }) => {
	const handler = vi.fn(() => "ok");
	const routes = {
		get: route.get("/").handler(handler),
		create: route.post("/").handler(handler),
		remove: route.delete("/").handler(handler),
	};
	const middleware = [
		csrf({ trustedOrigins: [trusted, "capacitor://localhost"] }),
	];
	const status = async (
		url: string,
		headers: Record<string, string>,
		method = "POST",
	) => (await fetch(url, { method, headers })).status;

	beforeEach(() => {
		handler.mockClear();
	});

	it("refuses unsafe requests from other origins before the route runs", async () => {
		await serve(routes, { middleware }, async (url) => {
			const refused: Record<string, string>[] = [
				{ "sec-fetch-site": "cross-site", origin: other },
				{ "sec-fetch-site": "same-site", origin: other },
				{ "sec-fetch-site": "cross-site", origin: "null" },
				{ "sec-fetch-site": "cross-site" },
				// `Sec-Fetch-Site` wins over an origin that matches the host.
				{ "sec-fetch-site": "cross-site", origin: url },
				{ origin: other },
				{ origin: "null" },
				{ origin: `${url}.evil.example` },
				{ origin: `${trusted}.evil.example` },
			];
			for (const headers of refused) {
				expect([headers, await status(url, headers)]).toEqual([headers, 403]);
			}
			expect(await status(url, { origin: other }, "DELETE")).toBe(403);
		});
		expect(handler).not.toHaveBeenCalled();
	});

	it("allows the same origin, trusted origins, other clients and safe methods", async () => {
		await serve(routes, { middleware }, async (url) => {
			const allowed: Record<string, string>[] = [
				{ "sec-fetch-site": "same-origin", origin: url },
				// A proxy can change the host.
				{ "sec-fetch-site": "same-origin", origin: "https://example.com" },
				{ "sec-fetch-site": "none" },
				{ "sec-fetch-site": "cross-site", origin: trusted },
				{ "sec-fetch-site": "cross-site", origin: "capacitor://localhost" },
				{ origin: url },
				// A proxy that ends TLS.
				{ origin: url.replace("http:", "https:") },
				{ origin: trusted },
				{},
			];
			for (const headers of allowed) {
				expect([headers, await status(url, headers)]).toEqual([headers, 200]);
			}
			const crossSite = { "sec-fetch-site": "cross-site", origin: other };
			expect(await status(url, crossSite, "GET")).toBe(200);
		});
	});
});
