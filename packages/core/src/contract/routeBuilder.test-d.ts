import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import { type } from "../standard-schema/type.ts";
import { route } from "./routeBuilder.ts";
import { noBody } from "./noBody.ts";
import { raw } from "./raw.ts";
import { sse } from "./sse.ts";
import { routeError } from "./routeError.ts";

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

	it("rejects builder operations incompatible with the selected state", () => {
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

	it("merges repeated meta", () => {
		const value = route
			.$meta<{ auth: "required" | "optional"; scope: string }>()
			.meta({ auth: "required", scope: "read" })
			.meta({ scope: "write" });
		expectTypeOf(value["~betterrest"].meta).toEqualTypeOf<{
			readonly auth: "required";
			readonly scope: "write";
		}>();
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

	it("defaults response statuses to 200, or 204 without a body, and reads them from options", () => {
		const value = route
			.get("/")
			.response(type<string>())
			.response(noBody(), { status: 202 })
			.response(noBody(), { description: "Empty" })
			.response(sse(type<number>()), { status: 206 });
		expectTypeOf<
			keyof (typeof value)["~betterrest"]["responses"]
		>().toEqualTypeOf<200 | 202 | 204 | 206>();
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
	});

	it("allows raw() only as a route's only response", () => {
		const post = type<{ id: string }>();
		route.get("/").response(raw());
		// @ts-expect-error raw() must be a route's only response.
		route.get("/").response(post).response(raw());
		// @ts-expect-error raw() must be a route's only response.
		route.get("/").response(raw()).response(post);
	});

	it("rejects a second response for the same status", () => {
		const post = type<{ id: string }>();
		route.get("/").response(post).response(noBody());
		// @ts-expect-error The route already defines a response for this status.
		route.get("/").response(post).response(post);
		const created = route.get("/").response(post, { status: 201 });
		// @ts-expect-error The route already defines a response for this status.
		created.response(post, { status: 201 });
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
		route.get("/").response(noBody(), { status: 302 });
	});

	it("rejects a body for a 204 response", () => {
		// @ts-expect-error A 204 response takes noBody().
		route.get("/").response(type<string>(), { status: 204 });
		// @ts-expect-error A 204 response takes noBody().
		route.get("/").response(sse(type<string>()), { status: 204 });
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
		route.get("/").error("LIMITED", { headers: type<Lowercase>() });
		// @ts-expect-error Received header names are lowercase.
		route.get("/").error("LIMITED", { headers: type<Uppercase>() });
		routeError("LIMITED", { status: 429, headers: type<Lowercase>() });
		// @ts-expect-error Received header names are lowercase.
		routeError("LIMITED", { status: 429, headers: type<Uppercase>() });
	});

	it("rejects prefixes and paths that end with a slash", () => {
		route.prefix("/api");
		route.prefix("/tenants/:tenant");
		// @ts-expect-error The slash would double where the prefix is joined.
		route.prefix("/api/");
		// @ts-expect-error The slash would double where the prefix is joined.
		route.prefix("/");
		// @ts-expect-error The client would request the slash, which no route has.
		route.get("/posts/");
	});
});
