import { type } from "@better-rest/core";
import {
	createRouteMatcher,
	flattenRouteImplementations,
	resolveImplementationPath,
	type RuntimeImplementationTree,
} from "./match.ts";
import { route } from "../builder/routeBuilder.ts";

const compile = (tree: RuntimeImplementationTree) =>
	flattenRouteImplementations(tree).map((implementation) => ({
		method: implementation.route.method,
		path: resolveImplementationPath(implementation.route.path),
		implementation,
	}));

describe("match", () => {
	it("rejects repeated parameter names", () => {
		expect(() =>
			createRouteMatcher(
				compile({
					item: route.get("/users/:id/items/:id").handler(() => "ok"),
				}),
			),
		).toThrow();
	});

	it("prefers static segments at every differing depth", () => {
		const paths = [
			"/:group/:id/edit",
			"/users/:id/edit",
			"/users/me/:action",
			"/users/me/edit",
		] as const;
		const tree = Object.fromEntries(
			paths.map((path) => [path, route.get(path).handler(() => path)]),
		);
		const match = createRouteMatcher(compile(tree));
		expect(match("GET", "http://localhost/users/me/edit")?.route.path).toBe(
			"/users/me/edit",
		);
		expect(match("GET", "http://localhost/users/42/edit")?.route.path).toBe(
			"/users/:id/edit",
		);
		expect(match("GET", "http://localhost/teams/42/edit")?.route.path).toBe(
			"/:group/:id/edit",
		);
		expect(match("POST", "http://localhost/users/me/edit")).toBeUndefined();
	});

	it("matches complete paths only", () => {
		const match = createRouteMatcher(
			compile({
				file: route.get("/files/:name/v1.0").handler(() => "file"),
				root: route.get("/").handler(() => "root"),
			}),
		);
		const matchPath = (path: string) => match("GET", `http://localhost${path}`);
		expect(matchPath("/files/a%20b/v1.0")).toMatchObject({
			route: { path: "/files/:name/v1.0" },
			params: { name: "a b" },
		});
		expect(matchPath("/files/50%/v1.0")?.params).toEqual({ name: "50%" });
		expect(matchPath("/files/a/v1x0")).toBeUndefined();
		expect(matchPath("/files/a/v1.0/extra")).toBeUndefined();
		expect(matchPath("/files//v1.0")).toBeUndefined();
		expect(matchPath("/files/a/v1.0/")).toBeUndefined();
		expect(matchPath("/")).toMatchObject({
			route: { path: "/" },
			params: undefined,
		});
	});
});

describe("flattenRouteImplementations", () => {
	it("rejects params defined on a path without dynamic segments", () => {
		expect(() =>
			flattenRouteImplementations({
				user: route
					.get("/users")
					.params(type<{ id: string }>())
					.handler(() => "ok"),
			}),
		).toThrow();
	});
});
