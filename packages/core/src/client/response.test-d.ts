import { route } from "../contract/routeBuilder.ts";
import { type RouteError, routeError } from "../contract/routeError.ts";
import { type } from "../standard-schema/type.ts";
import { raw } from "../contract/raw.ts";
import { sse, type SseEvent } from "../contract/sse.ts";
import type { JsonValue } from "../contract/json.ts";
import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import type {
	InferClientError,
	InferClientErrors,
	InferClientResponse,
	InferClientStreamData,
} from "./response.ts";

describe("client response inference", () => {
	it("types raw responses loosely and keeps defined errors", () => {
		const legacy = route
			.get("/legacy")
			.error("NOT_FOUND", { status: 404 })
			.response(raw());
		expectTypeOf<InferClientResponse<typeof legacy>>().toEqualTypeOf<{
			status: number;
			body: unknown;
			headers: Record<string, string>;
			cookies: readonly string[];
		}>();
		expectTypeOf<
			Extract<InferClientError<typeof legacy>, RouteError>["code"]
		>().toEqualTypeOf<"NOT_FOUND">();
	});

	it("uses transformed schema outputs in response unions", () => {
		const value = route
			.get("/")
			.response(
				type((input: string | { value: number }) => input),
				{
					headers: type((input: { count: string }) => ({
						count: Number(input.count),
					})),
				},
			)
			.response({ status: 204 });
		type Client = InferClientResponse<typeof value>;
		expectTypeOf<Client["status"]>().toEqualTypeOf<200 | 204>();
		expectTypeOf<Extract<Client, { status: 200 }>["body"]>().toEqualTypeOf<
			string | { value: number }
		>();
		expectTypeOf<Extract<Client, { status: 200 }>["headers"]>().toEqualTypeOf<
			Record<string, string> & { count: string }
		>();
		expectTypeOf<Extract<Client, { status: 204 }>>().toEqualTypeOf<{
			status: 204;
			body: undefined;
			headers: Record<string, string>;
			cookies: readonly string[];
		}>();
	});

	it("uses transformed schema outputs for streams", () => {
		const stream = route
			.get("/")
			.response(sse(type((input: string) => Number(input))));
		expectTypeOf<InferClientResponse<typeof stream>["body"]>().toEqualTypeOf<
			AsyncIterable<SseEvent<number>>
		>();
	});

	it("types bodies, events and error data as the JSON received", () => {
		type Comment = {
			at: Date;
			range: [Date, number];
			deleted?: Date;
			seen: Map<string, number>;
			meta: JsonValue;
			extra: unknown;
			publish(): void;
			replies: Comment[];
		};
		const value = route
			.get("/")
			.error("GONE", { status: 410, data: type<{ at: Date }>() })
			.response(type<Comment>())
			.response(sse(type<{ at: Date }>()), { status: 201 });
		type Body = Extract<
			InferClientResponse<typeof value>,
			{ status: 200 }
		>["body"];
		expectTypeOf<Omit<Body, "replies">>().toEqualTypeOf<{
			at: string;
			range: [string, number];
			deleted?: string;
			seen: {};
			meta: JsonValue;
			extra: unknown;
		}>();
		expectTypeOf<Body["replies"][number]["at"]>().toEqualTypeOf<string>();
		expectTypeOf<InferClientStreamData<typeof value>>().toEqualTypeOf<{
			at: string;
		}>();
		expectTypeOf<
			Extract<InferClientError<typeof value>, RouteError>["data"]
		>().toEqualTypeOf<{
			at: string;
		}>();
	});

	it("types headers as the strings received", () => {
		const value = route.get("/").response(type<string>(), {
			headers: type<{
				"x-count": number;
				"x-kind": "a" | "b";
				"x-next"?: number;
				"x-tag"?: string;
			}>(),
		});
		expectTypeOf<InferClientResponse<typeof value>["headers"]>().toEqualTypeOf<
			Record<string, string> & {
				"x-count": string;
				"x-kind": "a" | "b";
				"x-next"?: string;
				"x-tag"?: string;
			}
		>();
	});

	it("infers results for a route tree", () => {
		const get = route.get("/").response(type<string>());
		const tree = { users: { get } };
		expectTypeOf<
			InferClientResponse<typeof tree>["users"]["get"]
		>().toEqualTypeOf<InferClientResponse<typeof get>>();
	});

	it("infers defined errors from their schema outputs", () => {
		const NotFound = routeError("NOT_FOUND", {
			status: 404,
			data: type((input: number) => String(input)),
			headers: type((input: { retry: string }) => ({
				retry: Number(input.retry),
			})),
		});
		const value = route
			.get("/")
			.error(NotFound)
			.error("CONFLICT", { status: 409 });
		type Defined =
			| RouteError<
					"NOT_FOUND",
					string,
					404,
					Record<string, string> & { retry: string }
			  >
			| RouteError<"CONFLICT", undefined, 409, Record<string, string>>;
		expectTypeOf<InferClientError<typeof value>>().toEqualTypeOf<
			Defined | Error
		>();
		const plain = route.get("/");
		expectTypeOf<InferClientError<typeof plain>>().toEqualTypeOf<Error>();
		const tree = { users: { value, plain } };
		expectTypeOf<InferClientErrors<typeof tree>>().toEqualTypeOf<{
			users: { value: Defined | Error; plain: Error };
		}>();
		expectTypeOf<InferClientError<typeof tree>>().toEqualTypeOf<
			Defined | Error
		>();
	});

	it("unwraps stream event data", () => {
		const output = route.response(sse(type((input: string) => Number(input))));
		const response = route
			.get("/")
			.response(sse(type<{ value: number }>()))
			.response(type<{ message: string }>(), { status: 201 });
		const plain = route.response(type<string>());
		expectTypeOf<
			InferClientStreamData<typeof output>
		>().toEqualTypeOf<number>();
		expectTypeOf<InferClientStreamData<typeof response>>().toEqualTypeOf<{
			value: number;
		}>();
		expectTypeOf<InferClientStreamData<typeof plain>>().toEqualTypeOf<never>();
		const tree = { events: { output, response } };
		expectTypeOf<
			InferClientStreamData<typeof tree>["events"]["output"]
		>().toEqualTypeOf<number>();
	});

	it("keeps non-literal statuses", () => {
		type Wide = {
			readonly "~betterrest": {
				method: "GET";
				path: "/";
				responses: {
					[status: number]: { body: StandardSchemaV1<string> };
				};
			};
		};
		expectTypeOf<InferClientResponse<Wide>["status"]>().toEqualTypeOf<number>();
	});
});
