import { route } from "../builder/routeBuilder.ts";
import type { ResolvedRoute } from "@better-rest/core";
import { defineAppMiddleware, type AppResponse } from "./appMiddleware.ts";
import { createApp, type App } from "./createApp.ts";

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

	it("types what app middleware receives", () => {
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

	it("leaves the lazy context out of a copy of what app middleware receives", () => {
		const inner = defineAppMiddleware(({ next }) => next());
		defineAppMiddleware((request) =>
			inner({ ...request, context: request.context }),
		);
		// @ts-expect-error A spread doesn't copy `context`.
		defineAppMiddleware((request) => inner({ ...request }));
	});

	it("keeps app and route middleware apart", () => {
		// @ts-expect-error App middleware's `next()` returns another response.
		route.get("/").use(defineAppMiddleware(({ next }) => next()));
		const forRoutes = route.defineMiddleware(({ next }) => next());
		// @ts-expect-error Route middleware receives another `context` and `next()`.
		createApp(routes, { middleware: [forRoutes] });
		// @ts-expect-error The response has a body.
		defineAppMiddleware(async ({ next }) => {
			const { status, headers, cookies } = await next();
			return { status, headers, cookies };
		});
		// @ts-expect-error Middleware returns a response.
		defineAppMiddleware(({ next }) => void next());
	});
});
