import { contractRoute, type } from "@better-rest/core";
import { implement } from "./implement.ts";
import { call } from "../pipeline/call.ts";
import { respond } from "../pipeline/respond.ts";

const contract = {
	users: {
		get: contractRoute
			.get("/users/:id")
			.params(type<{ id: string }>())
			.response(type<{ name: string }>()),
	},
};

describe("implement", () => {
	it("should apply root guards and middleware to every route without changing the contract", async () => {
		const calls: string[] = [];
		const implementation = implement(contract)
			.guard(() => {
				calls.push("first");
			})
			.use(({ next }) => {
				calls.push("second");
				return next();
			});
		const get = implementation.routes.users.get.handler(({ params }) => ({
			name: params.id,
		}));
		expect(await call(get, { params: { id: "Ada" } })).toMatchObject({
			body: { name: "Ada" },
		});
		expect(calls).toEqual(["first", "second"]);

		const plain = implement(contract).routes.users.get.handler(() => ({
			name: "Ada",
		}));
		await call(plain, { params: { id: "1" } });
		expect(calls).toEqual(["first", "second"]);
	});

	it("runs shared guards and middleware once for each route of a router", async () => {
		const calls: string[] = [];
		const text = type<string>();
		const api = implement({
			handler: contractRoute.get("/handler").response(text),
			completed: contractRoute.get("/completed").response(text),
			group: { admin: contractRoute.get("/admin").response(text) },
		}).guard(() => {
			calls.push("user");
		});
		const admin = api.guard(() => {
			calls.push("admin");
		});
		const router = api.router({
			handler: () => "handler",
			completed: api.routes.completed
				.use(({ next }) => {
					calls.push("own");
					return next();
				})
				.handler(() => "completed"),
			group: { admin: admin.routes.group.admin.handler(() => "admin") },
		});
		expect((await call(router.handler)).body).toBe("handler");
		expect(calls.splice(0)).toEqual(["user"]);
		expect((await call(router.completed)).body).toBe("completed");
		expect(calls.splice(0)).toEqual(["user", "own"]);
		expect((await call(router.group.admin)).body).toBe("admin");
		expect(calls).toEqual(["user", "admin"]);
	});

	it("rejects a route that skips a router's guards or middleware", () => {
		const plain = implement(contract);
		const get = plain.routes.users.get.handler(() => ({ name: "Ada" }));
		const guarded = plain.guard(() => {});
		const used = plain.use(({ next }) => next());
		expect(() => guarded.router({ users: { get } })).toThrow();
		expect(() => used.router({ users: { get } })).toThrow();
		expect(() => plain.router({ users: { get } })).not.toThrow();
	});

	it("rejects contracts that already have a handler, guards or middleware", () => {
		const { get } = implement(contract).routes.users;
		expect(() =>
			implement({ get: get.handler(() => respond({ name: "Ada" })) }),
		).toThrow();
		expect(() => implement({ get: get.use(({ next }) => next()) })).toThrow();
		expect(() => implement({ get: get.guard(() => {}) })).toThrow();
	});
});
