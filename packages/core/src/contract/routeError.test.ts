import { type } from "../standard-schema/type.ts";
import {
	InternalServerError,
	isRouteError,
	RouteError,
	routeError,
} from "./routeError.ts";

describe("routeError", () => {
	it("creates RouteError subclasses that carry their definition", () => {
		const data = type<{ id: string }>();
		const UserNotFound = routeError("USER_NOT_FOUND", {
			status: 404,
			data,
			message: "User not found",
		});
		expect({ ...UserNotFound }).toMatchObject({
			code: "USER_NOT_FOUND",
			status: 404,
			data,
			message: "User not found",
		});

		const cause = new Error("missing row");
		const error = new UserNotFound({ data: { id: "1" }, cause });
		expect(error).toBeInstanceOf(RouteError);
		expect(error).toMatchObject({
			name: "RouteError",
			code: "USER_NOT_FOUND",
			status: 404,
			message: "User not found",
			data: { id: "1" },
			headers: {},
			cause,
		});
		expect(
			new UserNotFound({ data: { id: "1" }, message: "Gone" }).message,
		).toBe("Gone");
	});

	it("defaults to status 400 and the code as message, without data", () => {
		const Invalid = routeError("INVALID");
		expect(new Invalid()).toMatchObject({
			status: 400,
			message: "INVALID",
			data: undefined,
		});
	});

	it.each([
		["TOO_LOW", 399],
		["TOO_HIGH", 600],
	])("rejects the definition %s with status %s", (code, status) => {
		expect(() => routeError(code, { status })).toThrow();
	});

	it("holds the output of its data and headers schemas", () => {
		const UserNotFound = routeError("USER_NOT_FOUND", {
			status: 404,
			data: type((id: number) => ({ id: String(id) })),
			headers: type((input: { "x-id": number }) => ({
				"x-id": `${input["x-id"]}`,
			})),
		});
		expect(new UserNotFound({ data: 1, headers: { "x-id": 1 } })).toMatchObject(
			{ data: { id: "1" }, headers: { "x-id": "1" } },
		);
	});

	it("throws an internal error with the issues for invalid data, at their place in the body", () => {
		const issues = [{ message: "invalid", path: ["id"] }];
		const Invalid = routeError("INVALID", {
			data: {
				"~standard": {
					version: 1,
					vendor: "test",
					validate: () => ({ issues }),
				},
			},
		});
		let thrown: unknown;
		try {
			new Invalid({ data: "value" });
		} catch (error) {
			thrown = error;
		}
		expect(thrown).toBeInstanceOf(InternalServerError);
		expect(thrown).toMatchObject({
			cause: {
				body: [{ message: "invalid", path: ["data", "id"] }],
				headers: [],
			},
		});
	});

	it("leaves out the stack trace of 4xx errors only", () => {
		const NotFound = routeError("NOT_FOUND", { status: 404 });
		const Unavailable = routeError("UNAVAILABLE", { status: 503 });
		expect(new NotFound().stack ?? "").not.toContain("routeError.test");
		expect(new Unavailable().stack).toContain("routeError.test");
	});

	it("restores the global stack trace limit after creating a 4xx error", () => {
		const { stackTraceLimit } = Error;
		const NotFound = routeError("NOT_FOUND", { status: 404 });
		new NotFound();
		expect(Error.stackTraceLimit).toBe(stackTraceLimit);
	});

	it("rejects asynchronous schemas", () => {
		const Async = routeError("ASYNC", {
			data: type(async (value: number) => value),
		});
		expect(() => new Async({ data: 1 })).toThrow();
	});
});

describe("isRouteError", () => {
	it("checks for RouteErrors with one of the codes", () => {
		const Gone = routeError("GONE", { status: 410 });
		const gone: unknown = new Gone();
		expect(isRouteError(gone, "GONE")).toBe(true);
		expect(isRouteError(gone, "BUSY", "GONE")).toBe(true);
		expect(isRouteError(gone, "BUSY")).toBe(false);
		expect(isRouteError({ code: "GONE" } as unknown, "GONE")).toBe(false);
	});
});
