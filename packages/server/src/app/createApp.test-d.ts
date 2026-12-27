import { route } from "../builder/routeBuilder.ts";
import { RouteError, type ResolvedRoute } from "@better-rest/core";
import { defineAppMiddleware, type AppResponse } from "./appMiddleware.ts";
import { createApp, type App } from "./createApp.ts";
import { createApp as createNodeApp, type NodeApp } from "../node/createApp.ts";

type Env = { DB: { name: string } };

const routes = {
	health: route
		.$context<{ db?: Env["DB"] | number }>()
		.get("/health")
		.handler(() => "ok"),
};

describe("createApp", () => {
	it("infers the runtime arguments from the context function", () => {
		expectTypeOf(createApp(routes)).toEqualTypeOf<App>();
		expectTypeOf(
			createApp(routes, { context: { db: 1 } }),
		).toEqualTypeOf<App>();

		const app = createApp(routes, {
			context: (_request, env: Env) => ({ db: env.DB }),
		});
		expectTypeOf(app).toEqualTypeOf<App<[env: Env]>>();
		expectTypeOf(app.fetch).parameters.toEqualTypeOf<[Request, Env]>();
	});

	it("requires the arguments that app middleware reads", () => {
		const audit = defineAppMiddleware<[env: Env]>(({ args: [env], next }) => {
			expectTypeOf(env).toEqualTypeOf<Env>();
			return next();
		});
		const log = defineAppMiddleware(({ next }) => next());
		const app = createApp(routes, { middleware: [log, audit] });
		expectTypeOf(app.fetch).parameters.toEqualTypeOf<[Request, Env]>();
		const nodeApp = createNodeApp(routes, { middleware: [log, audit] });
		expectTypeOf(nodeApp).toEqualTypeOf<NodeApp<[Env]>>();
		const both = createApp(routes, {
			context: (_request, env: Env) => ({ db: env.DB }),
			middleware: [log, audit],
		});
		expectTypeOf(both.fetch).parameters.toEqualTypeOf<[Request, Env]>();
		// Middleware that doesn't read them leaves the app without any.
		expectTypeOf(createApp(routes, { middleware: [log] })).toEqualTypeOf<App>();
		expectTypeOf(
			createNodeApp(routes, { middleware: [log] }),
		).toEqualTypeOf<NodeApp>();
		createApp(routes, {
			middleware: [
				async ({ route: matched, next }) => {
					expectTypeOf(matched).toEqualTypeOf<ResolvedRoute | undefined>();
					const response = await next();
					expectTypeOf(response).toEqualTypeOf<AppResponse>();
					return response;
				},
			],
		});
	});

	it("keeps app and route middleware apart", () => {
		// @ts-expect-error App middleware receives `args`, which routes don't have.
		route.use(defineAppMiddleware(({ next }) => next()));
		const forRoutes = route.defineMiddleware(({ next }) => next());
		// @ts-expect-error Route middleware receives `context`, which apps don't have.
		createApp(routes, { middleware: [forRoutes] });
		// @ts-expect-error The response has a body.
		defineAppMiddleware(async ({ next }) => {
			const { status, headers, cookies } = await next();
			return { status, headers, cookies };
		});
		// @ts-expect-error Middleware returns a response.
		defineAppMiddleware(({ next }) => void next());
	});

	it("lets onError return only what can be sent, and not from async work", () => {
		createApp(routes, { onError: async () => {} });
		createApp(routes, { onError: () => new RouteError("GONE") });
		// @ts-expect-error Nothing awaits it.
		createApp(routes, { onError: async () => new RouteError("GONE") });
		// @ts-expect-error A plain object isn't an error.
		createApp(routes, { onError: () => ({ code: "GONE" }) });
	});
});
