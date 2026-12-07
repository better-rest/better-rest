/**
 * Each scenario is a directory in `scenarios/` of files that type-check as
 * they are, so the scenarios break with the API instead of drifting from it.
 * `$N` marks what each copy changes:
 *
 * - A file with `$N` in its name, such as `posts$N.ts`, is one copy, written
 *   once for each index with `$N` replaced by it. Copies differ in names and
 *   schema fields, so the checker cannot reuse one copy's types for another,
 *   the same as distinct resources of an app.
 * - In other files, each line with `$N` is repeated for every copy, such as the
 *   imports and keys of a route tree.
 *
 * A scenario that extends another one is checked together with its files, and
 * imports them from `../<name>/`.
 */
export type Scenario = {
	name: string;
	description: string;
	/** Copies of the `$N` files. */
	count: number;
	/** Routes in one copy. */
	routes: number;
	extends?: string;
};

export const scenarios: Scenario[] = [
	{
		name: "hello",
		description:
			"Trivial query and body routes with `type<T>()`, and a client call for each",
		count: 100,
		routes: 6,
	},
	{
		name: "crud",
		description:
			"Blog resources with Zod schemas, errors and `respond()` statuses, served with `createApp`",
		count: 40,
		routes: 5,
	},
	{
		name: "client",
		description:
			"`crud` plus a client calling every route, with `safe()` and type helpers",
		count: 40,
		routes: 5,
		extends: "crud",
	},
	{
		name: "tanstack",
		description:
			"`crud` plus TanStack Query options, keys and infinite queries for every route",
		count: 40,
		routes: 5,
		extends: "crud",
	},
	{
		name: "middleware",
		description:
			"Builders with `$meta`, `$context`, shared errors, and inline and reusable middleware injecting context",
		count: 40,
		routes: 4,
	},
	{
		name: "contract",
		description:
			"Contract-first: `@better-rest/core` contracts implemented with `implement()`, and a client from the contract",
		count: 40,
		routes: 4,
	},
	{
		name: "streams",
		description:
			"Server-Sent Event routes, inferred and defined with `sse()`, read by a client",
		count: 40,
		routes: 3,
	},
	{
		name: "helpers",
		description:
			"Handlers written apart from their routes with `InferServerRequest` and `InferServerHandler`",
		count: 40,
		routes: 3,
	},
];
