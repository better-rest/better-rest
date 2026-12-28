import { route } from "../contract/routeBuilder.ts";
import { sse } from "../contract/sse.ts";
import { type } from "../standard-schema/type.ts";
import { createClient } from "./createClient.ts";
import type { FetchLike } from "./request.ts";

describe("createClient", () => {
	it("mirrors nested contracts and resolves implicit paths", async () => {
		const fetch = vi.fn(async (_request: Request) => Response.json("Ada"));
		const contract = {
			users: {
				find: route.body(type<{ id: number }>()).response(type<string>()),
			},
		};
		const client = createClient(contract, {
			origin: "https://example.test",
			fetch,
		});
		expect(await client.users.find({ body: { id: 1 } })).toMatchObject({
			status: 200,
			body: "Ada",
		});
		const [request] = fetch.mock.calls[0]!;
		expect(request).toMatchObject({
			method: "POST",
			url: "https://example.test/users/find",
		});
		expect(await request.text()).toBe('{"id":1}');
	});

	it("sends requests under the origin and mount path, and needs an origin outside browsers", async () => {
		const fetch = vi.fn(async (_request: Request) => Response.json("Ada"));
		const contract = { users: route.get("/users").response(type<string>()) };
		await createClient(contract, {
			origin: "https://example.test/",
			mountPath: "/api/",
			fetch,
		}).users();
		expect(fetch.mock.calls[0]![0].url).toBe("https://example.test/api/users");
		expect(() =>
			createClient(contract, { origin: "https://example.test/api" }),
		).toThrow(TypeError);
		await expect(createClient(contract, { fetch }).users()).rejects.toThrow(
			TypeError,
		);
	});

	it("rejects path params that would reach another route", async () => {
		const contract = {
			get: route.get("/posts/:id").response(type<string>()),
		};
		const client = createClient(contract, {
			origin: "http://localhost",
			fetch: async () => Response.json("Ada"),
		});
		for (const id of ["", ".", ".."]) {
			await expect(client.get({ params: { id } })).rejects.toThrow(TypeError);
		}
	});

	it("sends requests with a custom fetch, which receives the called route and can retry", async () => {
		const calls: string[] = [];
		const signals: AbortSignal[] = [];
		const fetch: FetchLike = async (request, init, route) => {
			const send = async (request: Request) => {
				calls.push(`${request.url} ${route.path} ${await request.text()}`);
				signals.push(request.signal);
				return request.headers.get("authorization") === "Bearer fresh"
					? Response.json(init?.credentials)
					: new Response(null, { status: 401 });
			};
			const response = await send(request.clone());
			if (response.status !== 401) return response;
			request.headers.set("authorization", "Bearer fresh");
			return send(request);
		};
		const contract = {
			users: {
				rename: route.body(type<string>()).response(type<string>()),
			},
		};
		const client = createClient(contract, {
			origin: "https://example.test",
			fetchOptions: { credentials: "include" },
			fetch,
		});
		const controller = new AbortController();
		const { body } = await client.users.rename({
			body: "Ada",
			fetchOptions: { signal: controller.signal },
		});
		expect(body).toBe("include");
		const call = 'https://example.test/users/rename /users/rename "Ada"';
		expect(calls).toEqual([call, call]);
		controller.abort();
		expect(signals[1]!.aborted).toBe(true);
	});

	it("keeps the last event ID of a resumed stream until an event has one", async () => {
		const contract = {
			notifications: route
				.get("/notifications")
				.headers(type<{ "last-event-id"?: string }>())
				.response(sse(type<number>())),
		};
		const client = createClient(contract, {
			origin: "https://example.test",
			fetch: async () =>
				new Response("data: 1\n\nid: event_2\ndata: 2\n\n", {
					headers: { "content-type": "text/event-stream" },
				}),
		});
		const { body } = await client.notifications({
			headers: { "last-event-id": "event_1" },
		});
		const ids = [];
		for await (const event of body) ids.push(event.id);
		expect(ids).toEqual(["event_1", "event_2"]);
	});
});
