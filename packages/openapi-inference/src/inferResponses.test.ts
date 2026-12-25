import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp, createOpenApiDocument } from "@better-rest/server";
import { Ajv2020 } from "ajv/dist/2020.js";
import { responses } from "../fixtures/responses.ts";
import { router } from "../fixtures/router.ts";
import { inferResponses, type InferResponsesOptions } from "./index.ts";

const directory = path.dirname(fileURLToPath(import.meta.url));

describe("inferResponses", () => {
	it("documents a router's inferred responses", async () => {
		const onWarning = vi.fn();
		const inferredResponses = await inferResponses(
			path.join(directory, "../fixtures/router.ts"),
			{ onWarning },
		);
		const document = createOpenApiDocument(router, {
			inferredResponses: JSON.parse(JSON.stringify(inferredResponses)),
			info: { title: "Blog API" },
		});
		await expect(
			`${JSON.stringify(document, null, "\t")}\n`,
		).toMatchFileSnapshot("../fixtures/openapi.json.snap");
		expect(onWarning).toHaveBeenCalledExactlyOnceWith(
			expect.stringContaining("proxy"),
		);
	});

	it("describes the JSON that handlers send", async () => {
		const onWarning = vi.fn();
		const inferred = await inferResponses(
			path.join(directory, "../fixtures/responses.ts"),
			{ exportName: "responses", onWarning },
		);
		// Properties that a schema doesn't mention would otherwise be valid.
		const { routes, $defs } = JSON.parse(
			JSON.stringify(inferred),
			(_key, value) =>
				value?.type === "object" && value.properties
					? { additionalProperties: false, ...value }
					: value,
		) as typeof inferred;
		const app = createApp(responses);
		for (const name of Object.keys(responses)) {
			const response = await app.fetch(new Request(`http://localhost/${name}`));
			const ajv = new Ajv2020();
			ajv.validate(
				{ ...routes[name]?.[200]?.body, $defs },
				await response.json(),
			);
			expect({ name, errors: ajv.errors }).toEqual({ name, errors: null });
		}
		expect(onWarning).not.toHaveBeenCalled();
	});

	describe("with a router file", () => {
		let project: string;
		// Inside the package, where imports of better-rest resolve.
		beforeAll(async () => {
			await mkdir(path.join(directory, "../node_modules/.tmp"), {
				recursive: true,
			});
			project = await mkdtemp(
				path.join(directory, "../node_modules/.tmp/test-"),
			);
			await writeFile(
				path.join(project, "tsconfig.json"),
				JSON.stringify({
					compilerOptions: {
						module: "nodenext",
						target: "es2022",
						strict: true,
						allowImportingTsExtensions: true,
						noEmit: true,
						types: ["node"],
						paths: { "#models": ["./models.ts"] },
					},
				}),
			);
			await writeFile(
				path.join(project, "models.ts"),
				"export type User = { id: string };",
			);
		});
		afterAll(() => rm(project, { recursive: true }));

		const inferFrom = async (
			source: string,
			options?: InferResponsesOptions,
		) => {
			const file = path.join(project, "router.ts");
			await writeFile(
				file,
				`import { route } from "@better-rest/server";\n${source}`,
			);
			return inferResponses(file, options);
		};

		it("documents only the types it can't convert as {} and names their place", async () => {
			const onWarning = vi.fn();
			const { routes } = await inferFrom(
				`export const router = {
					posts: { list: route.get("/posts").handler(() => [{ id: "1", extra: {} as any }]) },
				};`,
				{ onWarning },
			);
			expect(routes["posts.list"]).toEqual({
				200: {
					body: {
						type: "array",
						items: {
							type: "object",
							properties: { id: { type: "string" }, extra: {} },
							required: ["id", "extra"],
						},
					},
				},
			});
			expect(onWarning).toHaveBeenCalledExactlyOnceWith(
				expect.stringMatching(/posts\.list.*extra/),
			);
		});

		it("warns about a handler that returns any", async () => {
			const onWarning = vi.fn();
			const { routes } = await inferFrom(
				`export const router = {
					posts: { get: route.get("/post").handler(() => JSON.parse("{}")) },
				};`,
				{ onWarning },
			);
			expect(routes).toEqual({});
			expect(onWarning).toHaveBeenCalledExactlyOnceWith(
				expect.stringContaining("posts.get"),
			);
		});

		it("rejects imports that TypeScript can't resolve", async () => {
			await expect(
				inferFrom(
					`import { post } from "./missing.ts";
					export const router = { get: route.get("/").handler(() => post) };`,
				),
			).rejects.toThrow("./missing.ts");
		});

		it("doesn't name a type after an interface whose properties it changes", async () => {
			const { routes, $defs } = await inferFrom(
				`interface Post { id: string; sentAt: Date }
				type Nullable<T> = { [K in keyof T]: T[K] | null };
				declare const draft: Nullable<Post>;
				declare const post: Post;
				export const router = {
					draft: route.get("/draft").handler(() => draft),
					post: route.get("/post").handler(() => post),
				};`,
			);
			expect(routes.draft?.[200]?.body).toMatchObject({ type: "object" });
			expect(routes.post?.[200]?.body).toEqual({ $ref: "#/$defs/Post" });
			expect($defs).toEqual({
				Post: {
					type: "object",
					properties: { id: { type: "string" }, sentAt: { type: "string" } },
					required: ["id", "sentAt"],
				},
			});
		});

		it("converts to the schemas of OpenAPI 3.0, with path aliases", async () => {
			const { routes } = await inferFrom(
				`import type { User } from "#models";
				declare const post: { pinned: true | null; author: User | null; range: [number, string] };
				export const api = { get: route.get("/").handler(() => post) };`,
				{ exportName: "api", target: "openapi-3.0" },
			);
			expect(routes.get?.[200]?.body?.properties).toEqual({
				pinned: { type: "boolean", enum: [true, null], nullable: true },
				author: { nullable: true, allOf: [{ $ref: "#/$defs/User" }] },
				range: {
					type: "array",
					items: { anyOf: [{ type: "number" }, { type: "string" }] },
					minItems: 2,
					maxItems: 2,
				},
			});
		});
	});
});
