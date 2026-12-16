import {
	safe,
	type,
	type InferClientError,
	type InferClientResponse,
} from "@better-rest/core";
import { call, type CallInput } from "./call.ts";
import {
	RequestValidationFailed,
	type RequestValidationIssues,
} from "./errors.ts";
import type { DefaultContext, ExtendContext } from "../builder/context.ts";
import { route } from "../builder/routeBuilder.ts";

const withRequest = route
	.post("/items/:id")
	.params(type<{ id: string }>())
	.headers(type<{ "content-type": "text/plain" }>())
	.body(type<string>())
	.handler(() => "ok");

const withContext = route
	.$context<{ user: string }>()
	.get("/")
	.handler(() => "ok");

const withPlain = route.get("/").handler(() => "ok");

describe("call types", () => {
	it("returns the client response of the route", () => {
		expectTypeOf(
			call(withRequest, {
				headers: { "content-type": "text/plain" },
				params: { id: "1" },
				body: "a",
			}),
		).resolves.toEqualTypeOf<InferClientResponse<typeof withRequest>>();
	});

	it("returns the handler's values, not the JSON a client receives", async () => {
		const get = route.get("/").handler(() => ({ at: new Date() }));
		expectTypeOf((await call(get)).body.at).toEqualTypeOf<Date>();
	});

	it("rejects with the client errors of the route", async () => {
		const { error } = await safe(
			call(withContext, { context: { user: "Ada" } }),
		);
		expectTypeOf(error).toEqualTypeOf<
			InferClientError<typeof withContext> | Error | undefined
		>();
	});

	it("types the data of defined built-in errors", () => {
		const defined = route
			.post("/")
			.body(type<{ name: string }>())
			.error(RequestValidationFailed)
			.handler(() => "ok");
		expectTypeOf<
			Extract<
				InferClientError<typeof defined>,
				{ code: "REQUEST_VALIDATION_FAILED" }
			>["data"]
		>().toEqualTypeOf<RequestValidationIssues>();
	});

	it("requires the request only when the client requires it", () => {
		call(withPlain);
		// @ts-expect-error params and body are required
		call(withRequest);
	});

	it("requires the initial context of the route", () => {
		expectTypeOf<CallInput<typeof withContext>["context"]>().toEqualTypeOf<
			ExtendContext<DefaultContext, { user: string }>
		>();
		call(withContext, { context: { user: "Ada" } });
		// @ts-expect-error The route requires its context.
		call(withContext);
	});
});

it("keeps the header types of the schema's output", () => {
	const counted = route
		.get("/")
		.response(type<string>(), { headers: type<{ "x-count": number }>() })
		.handler(({ respond }) => respond("ok", { headers: { "x-count": 1 } }));
	expectTypeOf(call(counted))
		.resolves.toHaveProperty("headers")
		.toEqualTypeOf<Record<string, string> & { "x-count": number }>();
});
