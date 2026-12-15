import { constructBaseRequest, executeRequest } from "./request.ts";

describe("request", () => {
	it("sends the call's signal on the request and its fetch options to fetch", async () => {
		const controller = new AbortController();
		const fetch = vi.fn(
			async (_request: Request, _init?: RequestInit) =>
				new Response(null, { status: 204 }),
		);
		const options = { origin: "http://localhost", fetch };
		await executeRequest({ method: "GET", path: "/" }, undefined, options);
		// `next` stands for a runtime's own option, which `RequestInit` lacks.
		const fetchOptions = {
			signal: controller.signal,
			cache: "no-store" as const,
			next: 60,
		};
		await executeRequest(
			{ method: "GET", path: "/" },
			{ fetchOptions },
			{ ...options, fetchOptions: { credentials: "include" } },
		);
		expect(fetch.mock.calls[0]).toHaveLength(1);
		const [request, init] = fetch.mock.calls[1]!;
		expect(init).toEqual({
			credentials: "include",
			cache: "no-store",
			next: 60,
		});
		expect(request.cache).toBe("no-store");
		controller.abort();
		expect(request.signal.aborted).toBe(true);
	});

	it("encodes path segments, repeated query values and defined headers", () => {
		const request = constructBaseRequest(
			"https://example.test",
			"/api",
			{ method: "GET", path: "/users/:id/:slug" },
			{
				params: { id: "a/b", slug: "hello world" },
				query: { tags: ["a", "b"], missing: undefined, page: 0 },
				headers: { count: 0, missing: undefined },
			},
		);
		expect(request.url).toBe(
			"https://example.test/api/users/a%2Fb/hello%20world?tags%5B%5D=a&tags%5B%5D=b&page=0",
		);
		expect(request.headers).toEqual({ count: "0" });
		// The mount path alone serves the `/` route.
		expect(
			constructBaseRequest(undefined, "/api", { method: "GET", path: "/" }, {})
				.url,
		).toBe("/api");
	});

	it("serializes JSON and applies header precedence", async () => {
		const fetch = vi.fn(
			async (_request: Request) => new Response(null, { status: 204 }),
		);
		await executeRequest(
			{
				method: "POST",
				path: "/users",
				request: { body: [] },
			},
			{
				body: { name: "Ada" },
				headers: { "x-token": "request", "X-Extra": 2 },
				fetchOptions: { cache: "no-store" },
			},
			{
				origin: "https://example.test",
				fetch,
				headers: {
					"X-Token": async () => "global",
					"x-version": Promise.resolve("2026-09"),
					omitted: () => undefined,
				},
				fetchOptions: { cache: "reload" },
			},
		);
		const [request] = fetch.mock.calls[0]!;
		expect(request).toMatchObject({
			url: "https://example.test/users",
			method: "POST",
			cache: "no-store",
		});
		expect(Object.fromEntries(request.headers)).toEqual({
			"x-token": "request",
			"x-extra": "2",
			"x-version": "2026-09",
			"content-type": "application/json",
		});
		expect(await request.text()).toBe('{"name":"Ada"}');
	});

	it("chooses the body format from the call's or the client's content type", async () => {
		const fetch = vi.fn(
			async (_request: Request) => new Response(null, { status: 204 }),
		);
		const post = (call: object) =>
			executeRequest(
				{ method: "POST", path: "/", request: { body: [] } },
				{ body: "Ada", ...call },
				{
					origin: "http://localhost",
					fetch,
					headers: { "Content-Type": "text/plain" },
				},
			);
		await post({});
		await post({ headers: { "content-type": "text/csv" } });
		await post({ headers: { "content-type": "application/json" } });
		const sent = await Promise.all(
			fetch.mock.calls.map(async ([request]) => [
				request.headers.get("content-type"),
				await request.text(),
			]),
		);
		expect(sent).toEqual([
			["text/plain", "Ada"],
			["text/csv", "Ada"],
			["application/json", '"Ada"'],
		]);
	});

	it("sends a Blob with its own type unless a content type is passed", async () => {
		const fetch = vi.fn(
			async (_request: Request) => new Response(null, { status: 204 }),
		);
		const post = (headers?: Record<string, string>) =>
			executeRequest(
				{ method: "POST", path: "/", request: { body: [] } },
				{ body: new Blob(["data"], { type: "image/png" }), headers },
				{ origin: "http://localhost", fetch },
			);
		await post();
		await post({ "content-type": "application/octet-stream" });
		const sent = await Promise.all(
			fetch.mock.calls.map(async ([request]) => [
				request.headers.get("content-type"),
				await request.text(),
			]),
		);
		expect(sent).toEqual([
			["image/png", "data"],
			["application/octet-stream", "data"],
		]);
	});

	it("leaves the content type of a FormData body to the runtime over a passed header", async () => {
		const fetch = vi.fn(
			async (_request: Request) => new Response(null, { status: 204 }),
		);
		await executeRequest(
			{
				method: "POST",
				path: "/upload",
				request: { body: [] },
			},
			{
				body: new FormData(),
				headers: { "content-type": "multipart/form-data" },
			},
			{ origin: "http://localhost", fetch },
		);
		// Fetch sets the multipart content type with its boundary.
		expect(fetch.mock.calls[0]![0].headers.get("content-type")).toMatch(
			/^multipart\/form-data; boundary=/,
		);
	});

	it("rejects a value its content type can't send before sending it", async () => {
		const fetch = vi.fn(async () => new Response(null, { status: 204 }));
		await expect(
			executeRequest(
				{ method: "POST", path: "/", request: { body: [] } },
				{ body: { name: "Ada" }, headers: { "content-type": "text/plain" } },
				{ origin: "http://localhost", fetch },
			),
		).rejects.toThrow(TypeError);
		expect(fetch).not.toHaveBeenCalled();
	});

	it("rejects a missing path param instead of sending it as undefined", async () => {
		const fetch = vi.fn(async () => new Response(null, { status: 204 }));
		await expect(
			executeRequest(
				{ method: "GET", path: "/users/:id" },
				{ params: {} },
				{
					origin: "http://localhost",
					fetch,
				},
			),
		).rejects.toThrow();
		expect(fetch).not.toHaveBeenCalled();
	});
});
