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

	it("completes a router from handlers, finished routes and extra routes", async () => {
		const greeting = contractRoute.get("/greeting").response(type<string>());
		const group = implement({ greeting })
			.guard(() => ({ context: { name: "Grace" } }))
			.router({ greeting: ({ context }) => context.name });
		const api = implement({
			...contract,
			use: greeting,
			group: { greeting },
		}).guard(() => ({ context: { name: "Ada" } }));
		const router = api.router({
			users: { get: ({ context }) => ({ name: context.name }) },
			use: api.routes.use
				.guard(({ context }) => ({ context: { name: `${context.name}!` } }))
				.handler(({ context }) => context.name),
			group,
			extra: implement(greeting).handler(() => "extra"),
		});
		const bodies = await Promise.all([
			call(router.users.get, { params: { id: "1" } }),
			call(router.use),
			call(router.group.greeting),
			call(router.extra),
		]);
		expect(bodies.map(({ body }) => body)).toEqual([
			{ name: "Ada" },
			"Ada!",
			"Grace",
			"extra",
		]);
	});

	it("rejects contracts that already have a handler, guards or middleware", () => {
		const get = implement(contract.users.get);
		expect(() =>
			implement(get.handler(() => respond({ name: "Ada" }))),
		).toThrow();
		expect(() => implement(get.use(({ next }) => next()))).toThrow();
		expect(() => implement(get.guard(() => {}))).toThrow();
	});
});
