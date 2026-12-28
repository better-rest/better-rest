import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import { type } from "../standard-schema/type.ts";
import { contractRoute } from "./routeBuilder.ts";
import { noBody } from "./noBody.ts";
import { raw } from "./raw.ts";
import { sse } from "./sse.ts";
import { routeError } from "./routeError.ts";

describe("routeBuilder types", () => {
	it("preserves method, path and response status literals", () => {
		const value = contractRoute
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
		contractRoute.get().post();
		// @ts-expect-error GET routes have no body.
		contractRoute.get().body(type<string>());
		// @ts-expect-error GET routes have no body.
		contractRoute.body(type<string>()).get();
		// @ts-expect-error The prefix comes before the method.
		contractRoute.get().prefix("/api");
		contractRoute.body(type<string>()).post();
		contractRoute.post().body(type<string>());
	});

	it("merges repeated meta", () => {
		const value = contractRoute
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
		contractRoute.meta({});
		const value = contractRoute
			.$meta<{ auth: boolean; scope: string }>()
			.get()
			.$meta<{ scope: number }>();
		value.meta({ auth: true, scope: 1 });
		// @ts-expect-error `scope` is a number in the later shape.
		value.meta({ scope: "read" });
	});

	it("defaults response statuses to 200, or 204 without a body, and reads them from options", () => {
		const value = contractRoute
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
		const authed = contractRoute.error(Unauthorized);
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
		contractRoute.get("/").response(raw());
		// @ts-expect-error raw() must be a route's only response.
		contractRoute.get("/").response(post).response(raw());
		// @ts-expect-error raw() must be a route's only response.
		contractRoute.get("/").response(raw()).response(post);
	});

	it("rejects a second response for the same status", () => {
		const post = type<{ id: string }>();
		contractRoute.get("/").response(post).response(noBody());
		// @ts-expect-error The route already defines a response for this status.
		contractRoute.get("/").response(post).response(post);
		const created = contractRoute.get("/").response(post, { status: 201 });
		// @ts-expect-error The route already defines a response for this status.
		created.response(post, { status: 201 });
		// @ts-expect-error The route already defines a response for this status.
		contractRoute.get("/").response(sse(post)).response(post);
	});

	it("rejects response statuses outside 200 to 299", () => {
		const post = type<{ id: string }>();
		contractRoute.get("/").response(post, { status: 299 });
		contractRoute.get("/").response(post, { status: 200 as number });
		// @ts-expect-error Errors use .error(), and other statuses raw().
		contractRoute.get("/").response(post, { status: 404 });
		// @ts-expect-error Errors use .error(), and other statuses raw().
		contractRoute.get("/").response(noBody(), { status: 302 });
	});

	it("rejects a body for a 204 response", () => {
		// @ts-expect-error A 204 response takes noBody().
		contractRoute.get("/").response(type<string>(), { status: 204 });
		// @ts-expect-error A 204 response takes noBody().
		contractRoute.get("/").response(sse(type<string>()), { status: 204 });
	});

	it("accepts params, query and headers schemas with any object input", () => {
		const coerced = {} as StandardSchemaV1<{ id: unknown }, { id: number }>;
		const value = contractRoute
			.get("/users/:id")
			.params(coerced)
			.query(type<{ since: Date }>())
			.headers(type<{ "x-count": unknown }>());
		expectTypeOf<
			NonNullable<(typeof value)["~betterrest"]["request"]>["params"]
		>().toEqualTypeOf<readonly [typeof coerced]>();
		// @ts-expect-error A query is an object of named values.
		contractRoute.get("/").query(type<string>());
		// @ts-expect-error Headers are an object of named values.
		contractRoute.get("/").headers(type<string[]>());
	});

	it("rejects optional params schema keys", () => {
		contractRoute.get("/users/:id").params(type<{ id: string }>());
		// @ts-expect-error Path params are always present.
		contractRoute.get("/users/:id").params(type<{ id?: string }>());
		contractRoute
			.get("/users/:id")
			// @ts-expect-error Extra optional keys are never provided.
			.params(type<{ id: string; include?: string }>());
	});

	it("rejects header names with uppercase letters", () => {
		type Lowercase = { "x-total": number };
		type Uppercase = { "X-Total": number };
		contractRoute.get("/").headers(type<{ authorization: string }>());
		contractRoute.get("/").headers(type<Record<string, string>>());
		// @ts-expect-error Received header names are lowercase.
		contractRoute.get("/").headers(type<{ Authorization: string }>());
		contractRoute
			.get("/")
			.response(type<string>(), { headers: type<Lowercase>() });
		contractRoute
			.get("/")
			// @ts-expect-error Received header names are lowercase.
			.response(type<string>(), { headers: type<Uppercase>() });
		contractRoute.get("/").error("LIMITED", { headers: type<Lowercase>() });
		// @ts-expect-error Received header names are lowercase.
		contractRoute.get("/").error("LIMITED", { headers: type<Uppercase>() });
		routeError("LIMITED", { status: 429, headers: type<Lowercase>() });
		// @ts-expect-error Received header names are lowercase.
		routeError("LIMITED", { status: 429, headers: type<Uppercase>() });
	});

	it("rejects prefixes and paths that end with a slash", () => {
		contractRoute.prefix("/api");
		contractRoute.prefix("/tenants/:tenant");
		// @ts-expect-error The slash would double where the prefix is joined.
		contractRoute.prefix("/api/");
		// @ts-expect-error The slash would double where the prefix is joined.
		contractRoute.prefix("/");
		// @ts-expect-error The client would request the slash, which no route has.
		contractRoute.get("/posts/");
	});
});
