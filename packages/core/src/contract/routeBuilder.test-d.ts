import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import { type } from "../standard-schema/type.ts";
import { route } from "./routeBuilder.ts";
import { raw } from "./raw.ts";
import { sse } from "./sse.ts";
import { routeError } from "./routeError.ts";
import type { DefaultMeta, OpenApiRouteOptions } from "./routeDefinition.ts";

describe("routeBuilder types", () => {
	it("preserves method, path and response status literals", () => {
		const value = route
			.get("/users/:id")
			.params(type<{ id: string }>())
			.response(type<string>());
		expectTypeOf(value["~betterrest"].method).toEqualTypeOf<"GET">();
		expectTypeOf(value["~betterrest"].path).toEqualTypeOf<"/users/:id">();
		expectTypeOf<
			keyof (typeof value)["~betterrest"]["responses"]
		>().toEqualTypeOf<200>();
	});

	it("normalizes definitions without expanding schemas", () => {
		const schema = type<{ name: string }>();
		const value = route.body(schema).response(schema);
		expectTypeOf(value["~betterrest"]).toEqualTypeOf<{
			readonly method: "POST";
			readonly path: undefined;
			request: {
				body: readonly [StandardSchemaV1<{ name: string }>];
			};
			responses: {
				200: { body: StandardSchemaV1<{ name: string }> };
			};
			readonly metaShape?: DefaultMeta;
		}>();
	});

	it("keeps descriptions out of definition types and accepts stream headers", () => {
		const schema = type<string>();
		const headers = type<{ "x-cursor": string }>();
		const output = route.response(schema, { description: "Name" });
		expectTypeOf(output["~betterrest"].responses).toEqualTypeOf<{
			200: { body: typeof schema };
		}>();
		const stream = route.get("/events").response(sse(schema), {
			headers,
			description: "Events",
		});
		expectTypeOf(stream["~betterrest"].responses).toEqualTypeOf<{
			200: {
				sse: typeof schema;
				headers: typeof headers;
			};
		}>();
	});

	it("rejects builder operations incompatible with the selected state", () => {
		expectTypeOf(route).not.toHaveProperty("input");
		expectTypeOf(route).not.toHaveProperty("output");
		expectTypeOf(route).not.toHaveProperty("streamOutput");
		// @ts-expect-error A route has one method.
		route.get().post();
		// @ts-expect-error GET routes have no body.
		route.get().body(type<string>());
		// @ts-expect-error GET routes have no body.
		route.body(type<string>()).get();
		// @ts-expect-error The prefix comes before the method.
		route.get().prefix("/api");
		route.body(type<string>()).post();
		route.post().body(type<string>());
	});

	it("merges repeated meta and OpenAPI details", () => {
		const value = route
			.$meta<{ auth: "required" | "optional"; scope: string }>()
			.meta({ auth: "required", scope: "read" })
			.openAPI({ tags: ["Posts"] })
			.meta({ scope: "write" })
			.openAPI({ summary: "List posts" });
		expectTypeOf(value["~betterrest"].meta).toEqualTypeOf<{
			readonly auth: "required";
			readonly scope: "write";
		}>();
		expectTypeOf(
			value["~betterrest"].openApi,
		).toEqualTypeOf<OpenApiRouteOptions>();
	});

	it("offers meta once a shape is declared and checks values against it", () => {
		// @ts-expect-error `.meta()` needs a declared shape.
		route.meta({});
		const value = route
			.$meta<{ auth: boolean; scope: string }>()
			.get()
			.$meta<{ scope: number }>();
		value.meta({ auth: true, scope: 1 });
		// @ts-expect-error `scope` is a number in the later shape.
		value.meta({ scope: "read" });
	});

	it("defaults response statuses to 200 and reads them from options", () => {
		const value = route
			.get("/")
			.response(type<string>())
			.response({ status: 204 })
			.response(sse(type<number>()), { status: 206 });
		expectTypeOf<
			keyof (typeof value)["~betterrest"]["responses"]
		>().toEqualTypeOf<200 | 204 | 206>();
		expectTypeOf(route.response()["~betterrest"].responses).toEqualTypeOf<{
			200: {};
		}>();
	});

	it("accumulates defined errors by code and keeps methods selectable", () => {
		const Unauthorized = routeError("UNAUTHORIZED", { status: 401 });
		const authed = route.error(Unauthorized);
		const value = authed.get("/me").error("INVALID", { data: type<string>() });
		expectTypeOf(value["~betterrest"].errors.UNAUTHORIZED).toEqualTypeOf<
			typeof Unauthorized
		>();
		expectTypeOf(
			value["~betterrest"].errors.INVALID.status,
		).toEqualTypeOf<400>();
		expectTypeOf(value["~betterrest"].responses).toEqualTypeOf<{}>();
	});

	it("allows raw() only as a route's only response", () => {
		const post = type<{ id: string }>();
		route.get("/").response(raw());
		// @ts-expect-error raw() must be a route's only response.
		route.get("/").response(post).response(raw());
		// @ts-expect-error raw() must be a route's only response.
		route.get("/").response(raw()).response(post);
		// @ts-expect-error raw() must be a route's only response.
		route.get("/").response(raw()).response({ status: 204 });
	});

	it("rejects a second response for the same status", () => {
		const post = type<{ id: string }>();
		route.get("/").response(post).response({ status: 204 });
		route.get("/").response(post, { status: 201 }).response(post);
		// @ts-expect-error The route already defines a response for this status.
		route.get("/").response(post).response(post);
		const created = route.get("/").response(post, { status: 201 });
		// @ts-expect-error The route already defines a response for this status.
		created.response(post, { status: 201 });
		// @ts-expect-error The route already defines a response for this status.
		route.get("/").response({ status: 204 }).response({ status: 204 });
		// @ts-expect-error The route already defines a response for this status.
		route.get("/").response(sse(post)).response(post);
	});

	it("rejects response statuses outside 200 to 299", () => {
		const post = type<{ id: string }>();
		route.get("/").response(post, { status: 299 });
		route.get("/").response(post, { status: 200 as number });
		// @ts-expect-error Errors use .error(), and other statuses raw().
		route.get("/").response(post, { status: 404 });
		// @ts-expect-error Errors use .error(), and other statuses raw().
		route.get("/").response(sse(post), { status: 500 });
		// @ts-expect-error Errors use .error(), and other statuses raw().
		route.get("/").response({ status: 302 });
	});

	it("accepts params, query and headers schemas with any object input", () => {
		const coerced = {} as StandardSchemaV1<{ id: unknown }, { id: number }>;
		const value = route
			.get("/users/:id")
			.params(coerced)
			.query(type<{ since: Date }>())
			.headers(type<{ "x-count": unknown }>());
		expectTypeOf<
			NonNullable<(typeof value)["~betterrest"]["request"]>["params"]
		>().toEqualTypeOf<readonly [typeof coerced]>();
		// @ts-expect-error A query is an object of named values.
		route.get("/").query(type<string>());
		// @ts-expect-error Headers are an object of named values.
		route.get("/").headers(type<string[]>());
	});

	it("rejects optional params schema keys", () => {
		route.get("/users/:id").params(type<{ id: string }>());
		// @ts-expect-error Path params are always present.
		route.get("/users/:id").params(type<{ id?: string }>());
		// @ts-expect-error Extra optional keys are never provided.
		route.get("/users/:id").params(type<{ id: string; include?: string }>());
	});

	it("rejects header names with uppercase letters", () => {
		type Lowercase = { "x-total": number };
		type Uppercase = { "X-Total": number };
		route.get("/").headers(type<{ authorization: string }>());
		route.get("/").headers(type<Record<string, string>>());
		// @ts-expect-error Received header names are lowercase.
		route.get("/").headers(type<{ Authorization: string }>());
		route.get("/").response(type<string>(), { headers: type<Lowercase>() });
		// @ts-expect-error Received header names are lowercase.
		route.get("/").response(type<string>(), { headers: type<Uppercase>() });
		const stream = sse(type<string>());
		// @ts-expect-error Received header names are lowercase.
		route.get("/").response(stream, { headers: type<Uppercase>() });
		// @ts-expect-error Received header names are lowercase.
		route.get("/").response({ status: 204, headers: type<Uppercase>() });
		route.get("/").error("LIMITED", { headers: type<Lowercase>() });
		// @ts-expect-error Received header names are lowercase.
		route.get("/").error("LIMITED", { headers: type<Uppercase>() });
		routeError("LIMITED", { status: 429, headers: type<Lowercase>() });
		// @ts-expect-error Received header names are lowercase.
		routeError("LIMITED", { status: 429, headers: type<Uppercase>() });
	});

	it("only allows prefixes before a method is selected", () => {
		// @ts-expect-error A method path already includes the prefix.
		route.get("/posts").prefix("/api");
	});

	it("rejects prefixes that end with a slash", () => {
		route.prefix("/api");
		route.prefix("/tenants/:tenant");
		// @ts-expect-error The slash would double where the prefix is joined.
		route.prefix("/api/");
		// @ts-expect-error The slash would double where the prefix is joined.
		route.prefix("/");
	});
});
