import { route } from "./routeBuilder.ts";
import { type } from "../standard-schema/type.ts";
import type { InferClientRequest } from "../client/request.ts";
import type { ExtraHeaders, ServerRequest } from "./request.ts";

describe("request inference", () => {
	it("intersects stacked inputs and right-merges transformed outputs", () => {
		const value = route
			.post("/")
			.body(
				type((input: { first: string; shared: string }) => ({
					first: Number(input.first),
					shared: 1,
				})),
			)
			.body(
				type((input: { second: string; shared: string }) => ({
					second: Number(input.second),
					shared: "later",
				})),
			)
			.params(type((input: { id: string }) => ({ id: Number(input.id) })))
			.query(type((input: { page: string }) => ({ page: Number(input.page) })));
		expectTypeOf<InferClientRequest<typeof value>["body"]>().toEqualTypeOf<
			{ first: string; shared: string } & { second: string; shared: string }
		>();
		expectTypeOf<ServerRequest<(typeof value)["~betterrest"]>>().toEqualTypeOf<{
			body: { first: number; second: number; shared: string };
			params: { id: number };
			query: { page: number };
		}>();
	});

	it("infers string params from dynamic path segments without a params schema", () => {
		const value = route.get("/users/:id/posts/:slug");
		expectTypeOf<InferClientRequest<typeof value>>().toEqualTypeOf<{
			params: { id: string; slug: string };
			headers?: ExtraHeaders;
		}>();
		expectTypeOf<ServerRequest<(typeof value)["~betterrest"]>>().toEqualTypeOf<{
			params: { id: string; slug: string };
		}>();

		const withQuery = route.get("/users/:id").query(type<{ page: string }>());
		expectTypeOf<InferClientRequest<typeof withQuery>>().toEqualTypeOf<{
			params: { id: string };
			query: { page: string };
			headers?: ExtraHeaders;
		}>();

		const explicit = route
			.get("/users/:id")
			.params(type((input: { id: string }) => ({ id: Number(input.id) })));
		expectTypeOf<
			ServerRequest<(typeof explicit)["~betterrest"]>
		>().toEqualTypeOf<{
			params: { id: number };
		}>();

		const staticPath = route.get("/users");
		expectTypeOf<InferClientRequest<typeof staticPath>>().toEqualTypeOf<{
			headers?: ExtraHeaders;
		}>();
	});

	it("lets clients omit segments the server always receives", () => {
		const optional = route
			.get("/")
			.query(type<{ page?: number }>())
			.headers(type<{ "x-trace"?: string }>());
		expectTypeOf<InferClientRequest<typeof optional>>().toEqualTypeOf<{
			query?: { page?: number };
			headers?: { "x-trace"?: string } & ExtraHeaders;
		}>();
		expectTypeOf<
			ServerRequest<(typeof optional)["~betterrest"]>
		>().toEqualTypeOf<{
			query: { page?: number };
			headers: { "x-trace"?: string };
		}>();

		// An omitted body is `undefined`, so only its schema can make it optional.
		const fields = route.post("/").body(type<{ note?: string }>());
		expectTypeOf<InferClientRequest<typeof fields>>().toEqualTypeOf<{
			body: { note?: string };
			headers?: ExtraHeaders;
		}>();
		const omittable = route.post("/").body(type<string | undefined>());
		expectTypeOf<InferClientRequest<typeof omittable>>().toEqualTypeOf<{
			body?: string | undefined;
			headers?: ExtraHeaders;
		}>();
		expectTypeOf<
			ServerRequest<(typeof omittable)["~betterrest"]>
		>().toEqualTypeOf<{
			body: string | undefined;
		}>();
	});

	it("types the content type of a body as a header", () => {
		const csv = route
			.post("/")
			.headers(type<{ "content-type": "text/csv" }>())
			.body(type<string>());
		expectTypeOf<InferClientRequest<typeof csv>>().toEqualTypeOf<{
			headers: { "content-type": "text/csv" } & ExtraHeaders;
			body: string;
		}>();
		expectTypeOf<ServerRequest<(typeof csv)["~betterrest"]>>().toEqualTypeOf<{
			headers: { "content-type": "text/csv" };
			body: string;
		}>();
	});

	it("distinguishes segmented and empty requests", () => {
		const empty = route.get("/");
		expectTypeOf<InferClientRequest<typeof empty>>().toEqualTypeOf<{
			headers?: ExtraHeaders;
		}>();
		expectTypeOf<ServerRequest<(typeof empty)["~betterrest"]>>().toEqualTypeOf<
			Record<never, never>
		>();
	});

	it("infers required and optional request headers", () => {
		const value = route
			.get("/")
			.headers(type<{ token: string; optional?: string }>());
		expectTypeOf<InferClientRequest<typeof value>>().toEqualTypeOf<{
			headers: { token: string; optional?: string } & ExtraHeaders;
		}>();
		const optional = route.get("/").headers(type<{ token?: string }>());
		expectTypeOf<InferClientRequest<typeof optional>>().toEqualTypeOf<{
			headers?: { token?: string } & ExtraHeaders;
		}>();
	});

	it("makes headers guaranteed by the client's headers optional", () => {
		const value = route
			.get("/")
			.headers(type<{ token: string; optional?: string }>());
		const clientHeaders = { token: async () => "token" };
		expectTypeOf<
			InferClientRequest<typeof value, typeof clientHeaders>
		>().toEqualTypeOf<{
			headers?: { token?: string; optional?: string } & ExtraHeaders;
		}>();
		const uncertainHeaders = { token: (): string | undefined => undefined };
		expectTypeOf<
			InferClientRequest<typeof value, typeof uncertainHeaders>
		>().toEqualTypeOf<{
			headers: { token: string; optional?: string } & ExtraHeaders;
		}>();
		const tree = { users: { value } };
		expectTypeOf<
			InferClientRequest<typeof tree, typeof clientHeaders>["users"]["value"]
		>().toEqualTypeOf<InferClientRequest<typeof value, typeof clientHeaders>>();
	});

	it("infers requests for a route tree", () => {
		const get = route.get("/users/:id").params(type<{ id: string }>());
		const tree = { users: { get } };
		expectTypeOf<
			InferClientRequest<typeof tree>["users"]["get"]
		>().toEqualTypeOf<InferClientRequest<typeof get>>();
	});

	it("infers params only from :name segments", () => {
		expectTypeOf<
			InferClientRequest<ReturnType<typeof route.get<"/users/:id/{tab}">>>
		>().toEqualTypeOf<{ params: { id: string }; headers?: ExtraHeaders }>();
	});

	it("infers params from prefixes", () => {
		const tenant = route.prefix("/tenants/:tenant");
		expectTypeOf<
			InferClientRequest<ReturnType<typeof tenant.get<"/posts/:id">>>
		>().toEqualTypeOf<{
			params: { tenant: string; id: string };
			headers?: ExtraHeaders;
		}>();
		// A path derived from tree keys keeps the prefix params.
		expectTypeOf<
			InferClientRequest<ReturnType<typeof tenant.get<undefined>>>
		>().toEqualTypeOf<{ params: { tenant: string }; headers?: ExtraHeaders }>();
	});
});
