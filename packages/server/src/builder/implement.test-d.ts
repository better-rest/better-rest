import { noBody, raw, contractRoute, sse, type } from "@better-rest/core";
import type { DefaultContext, ExtendContext } from "./context.ts";
import { implement } from "./implement.ts";
import { createApp } from "../app/createApp.ts";
import { respond } from "../pipeline/respond.ts";
import type { ContractImplementer } from "./implement.types.ts";
import type {
	InferServerHandler,
	InferServerRequest,
	RouteHandler,
	RouteRequest,
} from "./routeBuilder.types.ts";

const contract = {
	users: {
		get: contractRoute
			.get("/users/:id")
			.params(type<{ id: string }>())
			.response(type<{ name: string }>()),
	},
};

const transformed = contractRoute
	.get("/users/:id")
	.params(type((value: { id: string }) => ({ id: Number(value.id) })))
	.response(type<string>());
const transformedContract = { users: { get: transformed } };

type Values = { requestId: string };
declare const implementation: ContractImplementer<
	typeof transformedContract,
	Values
>;

describe("implement types", () => {
	it("should infer route inputs, context, and implementation shape", () => {
		const implementation = implement(contract).$context<{
			requestId: string;
		}>();

		implementation.routes.users.get.handler((request) => {
			expectTypeOf(request.params).toEqualTypeOf<{ id: string }>();
			expectTypeOf(request.context.requestId).toEqualTypeOf<string>();

			return respond({ name: "Ada" });
		});
	});

	it("passes handler fields and transformed requests through middleware", () => {
		implementation
			.guard(({ context }) => {
				expectTypeOf(context.requestId).toEqualTypeOf<string>();
				return { context: { tenant: "t" } };
			})
			.routes.users.get.use(({ params, context, next }) => {
				expectTypeOf(params.id).toEqualTypeOf<number>();
				expectTypeOf(context.tenant).toEqualTypeOf<string>();
				return next();
			})
			.handler((request) => {
				expectTypeOf(request).toEqualTypeOf<
					RouteRequest<
						(typeof transformed)["~betterrest"],
						{ requestId: string; tenant: string }
					>
				>();
				return respond(request.context.requestId);
			});
	});

	it("types a tree's errors as the ones all its routes define", () => {
		const base = contractRoute.error("UNAUTHORIZED", { status: 401 });
		const a = base.get("/a");
		const b = base.get("/b").error("GONE", { status: 410 });
		implement({ a, nested: { b } }).guard(({ errors }) => {
			expectTypeOf(errors.UNAUTHORIZED).toBeFunction();
			expectTypeOf(errors.GONE).toBeUnknown();
		});
	});

	it("accepts separately typed handlers and extends context", () => {
		const handler: RouteHandler<
			(typeof transformed)["~betterrest"],
			Values
		> = ({ params }) => respond(String(params.id));
		implementation.routes.users.get.handler(handler);
		implementation
			.$context<{ count: number }>()
			.routes.users.get.$context<{ requestId: "1" }>()
			.handler(({ context }) => {
				expectTypeOf(context.count).toEqualTypeOf<number>();
				expectTypeOf(context.requestId).toEqualTypeOf<"1">();
				// @ts-expect-error Context keys must be declared or injected.
				void context.missing;
				return respond("ok");
			});
	});

	it("infers the selected context from implementer routes and trees", () => {
		const implementation = implement(contract).$context<Values>();
		expectTypeOf<
			InferServerRequest<typeof implementation.routes.users.get>["context"]
		>().toEqualTypeOf<Readonly<ExtendContext<DefaultContext, Values>>>();
		type Handlers = InferServerHandler<typeof implementation.routes>;
		expectTypeOf<keyof Handlers>().toEqualTypeOf<"users">();
		expectTypeOf<
			InferServerRequest<
				typeof implementation.routes
			>["users"]["get"]["context"]
		>().toEqualTypeOf<Readonly<ExtendContext<DefaultContext, Values>>>();
	});

	it("offers handler() on contract routes with responses", () => {
		const api = {
			empty: contractRoute.delete("/session").response(noBody()),
			file: contractRoute.get("/file").response(raw()),
			inferred: contractRoute.get("/inferred"),
		};
		implement(api).routes.empty.handler(() =>
			respond(undefined, { status: 204 }),
		);
		implement(api).routes.file.handler(() => new Response("file"));
		// @ts-expect-error A contract route defines its responses.
		implement(api).routes.inferred.handler(() => "any value");
	});
});

describe("router types", () => {
	const text = type<{ id: string }>();
	const posts = {
		get: contractRoute
			.get("/posts/:id")
			.params(type<{ id: string }>())
			.response(text)
			.error("GONE", { status: 410 }),
		create: contractRoute
			.post("/posts")
			.body(type<{ title: string }>())
			.response(text, { status: 201 })
			.response(text),
	};
	const api = implement({ posts }).$context<Values>();
	const get = api.routes.posts.get.handler(({ params }) => params);

	it("types handlers from the contract, and keeps completed routes", () => {
		const admin = api.guard(() => ({ context: { admin: "Ada" } }));
		const mixed = api.router({
			posts: {
				get,
				create: admin.routes.posts.create.handler(({ context }) => ({
					id: context.admin + context.requestId,
				})),
			},
		});
		expectTypeOf(mixed.posts.get).toEqualTypeOf(get);
		const router = api.router({
			posts: {
				get: ({ params, context, errors }) => {
					expectTypeOf(params).toEqualTypeOf<{ id: string }>();
					expectTypeOf(context.requestId).toEqualTypeOf<string>();
					if (!params.id) throw errors.GONE();
					return { id: params.id };
				},
				create: ({ body, respond }) =>
					respond({ id: body.title }, { status: 201 }),
			},
		});
		expectTypeOf(router.posts.get).toExtend<{
			"~betterrest": (typeof posts.get)["~betterrest"];
		}>();
		// @ts-expect-error The routes need `requestId` in context.
		createApp(router);
		createApp(router, { context: { requestId: "1" } });
	});

	it("types every kind of response", () => {
		implement({
			empty: contractRoute.delete("/session").response(noBody()),
			file: contractRoute.get("/file").response(raw()),
			events: contractRoute.get("/events").response(sse(text)),
		}).router({
			empty: () => undefined,
			file: () => new Response("file"),
			events: async function* () {
				yield { id: "1" };
			},
		});
	});

	it("rejects a router that doesn't match the contract", () => {
		const create = () => ({ id: "1" });
		// @ts-expect-error `create` is missing.
		api.router({ posts: { get } });
		// @ts-expect-error The response has no `id`.
		api.router({ posts: { get, create: () => ({ name: "Ada" }) } });
		// @ts-expect-error It's another route of the contract.
		api.router({ posts: { get, create: get } });
		// @ts-expect-error The contract's routes have no handlers.
		api.router({ posts });
		// @ts-expect-error The contract has no `health`.
		api.router({ posts: { get, create }, health: () => "ok" });
		// @ts-expect-error The contract has no `posts.latest`.
		api.router({ posts: { get, create, latest: get } });
		// @ts-expect-error It takes a contract, not one of its routes.
		implement(posts.get);
		implement({ inferred: contractRoute.get("/") }).router({
			// @ts-expect-error A contract route defines its responses.
			inferred: () => "ok",
		});
	});

	it("allows any key in a contract", () => {
		const named = implement({ use: posts.get, routes: { router: posts.get } });
		named.routes.routes.router.handler(({ params }) => params);
		named.router({
			use: ({ params }) => params,
			routes: { router: ({ params }) => params },
		});
	});
});
