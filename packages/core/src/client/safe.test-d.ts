import type { ClientRouteError } from "../contract/response.ts";
import { route } from "../contract/routeBuilder.ts";
import { isRouteError, RouteError } from "../contract/routeError.ts";
import { type } from "../standard-schema/type.ts";
import { createClient } from "./createClient.ts";
import { safe } from "./safe.ts";

describe("safe types", () => {
	it("reads the error type of client calls and narrows the data", async () => {
		const definition = route
			.get("/")
			.response(type<string>())
			.error("GONE", { status: 410 });
		const client = createClient(definition);
		const result = await safe(client());
		if (result.error) {
			expectTypeOf(result.error).toEqualTypeOf<
				ClientRouteError<(typeof definition)["~betterrest"]> | Error
			>();
			expectTypeOf(result.data).toEqualTypeOf<undefined>();
		} else {
			expectTypeOf(result.data.body).toEqualTypeOf<string>();
		}
		const { error, data } = await safe(client());
		if (!error) {
			expectTypeOf(data.body).toEqualTypeOf<string>();
		}
	});

	it("narrows client errors by code with isRouteError", async () => {
		const gone = route
			.get("/")
			.error("GONE", { status: 410, data: type<{ id: string }>() })
			.error("BUSY", { status: 503 });
		const other = route.get("/other").error("LOCKED", { status: 423 });
		type Errors = ClientRouteError<(typeof gone)["~betterrest"]>;
		type Gone = Extract<Errors, { code: "GONE" }>;
		const client = createClient({ gone, other });
		const { error } = await safe(client.gone());
		if (isRouteError(error, "GONE")) {
			expectTypeOf(error).toEqualTypeOf<Gone>();
			expectTypeOf(error.data).toEqualTypeOf<{ id: string }>();
		} else if (isRouteError(error, "BUSY")) {
			expectTypeOf(error.status).toEqualTypeOf<503>();
		} else {
			expectTypeOf(error).toEqualTypeOf<Error | undefined>();
		}
		if (isRouteError(error, "GONE", "BUSY")) {
			expectTypeOf(error).toEqualTypeOf<Errors>();
		}
		// @ts-expect-error The route doesn't define this code.
		isRouteError(error, "LOCKED");
		// @ts-expect-error A code is required.
		isRouteError(error);

		const caught: unknown = error;
		if (isRouteError(caught, "GONE")) {
			expectTypeOf(caught).toEqualTypeOf<RouteError<"GONE">>();
		}
		if (isRouteError(caught, "GONE", "LOCKED")) {
			expectTypeOf(caught.code).toEqualTypeOf<"GONE" | "LOCKED">();
			expectTypeOf(caught.data).toBeUnknown();
		}
	});
});
