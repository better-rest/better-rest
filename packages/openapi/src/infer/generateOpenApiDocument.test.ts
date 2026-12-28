import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "@better-rest/server";
import { Ajv2020 } from "ajv/dist/2020.js";
import { responses } from "../../fixtures/responses.ts";
import {
	generateOpenApiDocument,
	type GenerateOpenApiDocumentOptions,
} from "./index.ts";

const fixtures = path.join(
	path.dirname(fileURLToPath(import.meta.url)),
	"../../fixtures",
);

const bodySchemaOf = (
	{ paths }: Awaited<ReturnType<typeof generateOpenApiDocument>>,
	routePath: string,
) =>
	paths[routePath]?.get?.responses[200]?.content?.["application/json"]?.schema;

describe("generateOpenApiDocument", () => {
	it("documents a router's inferred responses", async () => {
		const onWarning = vi.fn();
		const document = await generateOpenApiDocument(
			path.join(fixtures, "router.ts"),
			{ info: { title: "Blog API" }, onWarning },
		);
		await expect(
			`${JSON.stringify(document, null, "\t")}\n`,
		).toMatchFileSnapshot("../../fixtures/openapi.json.snap");
		expect(onWarning).toHaveBeenCalledExactlyOnceWith(
			expect.stringContaining("proxy"),
		);
	});

	it("describes the JSON that handlers send", async () => {
		const onWarning = vi.fn();
		const generated = await generateOpenApiDocument(
			path.join(fixtures, "responses.ts"),
			{ exportName: "responses", onWarning },
		);
		// Properties that a schema doesn't mention would otherwise be valid.
		const document = JSON.parse(JSON.stringify(generated), (_key, value) =>
			value?.type === "object" && value.properties
				? { additionalProperties: false, ...value }
				: value,
		) as typeof generated;
		const app = createApp(responses);
		for (const name of Object.keys(responses)) {
			const response = await app.fetch(new Request(`http://localhost/${name}`));
			const schema = bodySchemaOf(document, `/${name}`);
			expect(schema).toBeDefined();
			const ajv = new Ajv2020({
				strict: false,
				formats: {
					"date-time": (value) => new Date(value).toJSON() === value,
					double: true,
				},
			});
			ajv.validate(
				{ ...schema, components: document.components },
				await response.json(),
			);
			expect({ name, errors: ajv.errors }).toEqual({ name, errors: null });
		}
		expect(onWarning).not.toHaveBeenCalled();
	});

	describe("with a router file", () => {
		const projects: string[] = [];
		afterAll(() =>
			Promise.all(projects.map((project) => rm(project, { recursive: true }))),
		);

		// A directory for each, since modules are imported once. Inside the package,
		// where imports of better-rest resolve.
		const generateFrom = async (
			source: string,
			options?: GenerateOpenApiDocumentOptions,
		) => {
			const project = await mkdtemp(path.join(fixtures, ".tmp-"));
			projects.push(project);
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
			const file = path.join(project, "router.ts");
			await writeFile(
				file,
				`import { raw, route } from "@better-rest/server";\n${source}`,
			);
			return generateOpenApiDocument(file, options);
		};

		it("documents only the types it can't convert as {} and names their place", async () => {
			const onWarning = vi.fn();
			const document = await generateFrom(
				`export const router = {
					posts: { list: route.get("/posts").handler(() => [{ id: "1", extra: {} as any }]) },
				};`,
				{ onWarning },
			);
			expect(bodySchemaOf(document, "/posts")).toEqual({
				type: "array",
				items: {
					type: "object",
					properties: { id: { type: "string" }, extra: {} },
					required: ["id", "extra"],
				},
			});
			expect(onWarning).toHaveBeenCalledExactlyOnceWith(
				expect.stringMatching(/posts\.list.*extra/),
			);
		});

		it("warns about a handler that returns any, unless its response is defined", async () => {
			const onWarning = vi.fn();
			const document = await generateFrom(
				`export const router = {
					posts: { get: route.get("/post").handler(() => JSON.parse("{}")) },
					proxy: route.get("/proxy").response(raw()).handler(() => new Response()),
				};`,
				{ onWarning },
			);
			expect(document.paths["/post"]?.get?.responses).toHaveProperty("default");
			expect(onWarning).toHaveBeenCalledExactlyOnceWith(
				expect.stringContaining("posts.get"),
			);
		});

		it("documents a file that can be missing as a file", async () => {
			const onWarning = vi.fn();
			const document = await generateFrom(
				`declare const cover: Blob | null;
				declare const report: Buffer | undefined;
				export const router = {
					cover: route.get("/cover").handler(() => cover),
					report: route.get("/report").handler(() => report),
				};`,
				{ onWarning },
			);
			for (const path of ["/cover", "/report"]) {
				const response = document.paths[path]?.get?.responses[200];
				expect(response?.content).toEqual({ "*/*": { schema: {} } });
			}
			expect(onWarning).not.toHaveBeenCalled();
		});

		it("rejects imports that TypeScript can't resolve", async () => {
			await expect(
				generateFrom(
					`import type { Post } from "./missing.ts";
					declare const post: Post;
					export const router = { get: route.get("/").handler(() => post) };`,
				),
			).rejects.toThrow("./missing.ts");
		});

		it("rejects a file that doesn't export the routes", async () => {
			await expect(
				generateFrom(`export const api = { get: route.get("/") };`),
			).rejects.toThrow(TypeError);
		});

		it("doesn't name a type after an interface whose properties it changes", async () => {
			const document = await generateFrom(
				`interface Post { id: string; sentAt: Date }
				type Nullable<T> = { [K in keyof T]: T[K] | null };
				declare const draft: Nullable<Post>;
				declare const post: Post;
				export const router = {
					draft: route.get("/draft").handler(() => draft),
					post: route.get("/post").handler(() => post),
				};`,
			);
			expect(bodySchemaOf(document, "/draft")).toMatchObject({
				type: "object",
			});
			expect(bodySchemaOf(document, "/post")).toEqual({
				$ref: "#/components/schemas/Post",
			});
			expect(document.components?.schemas).toEqual({
				Post: {
					type: "object",
					properties: {
						id: { type: "string" },
						sentAt: { type: "string", format: "date-time" },
					},
					required: ["id", "sentAt"],
				},
			});
		});

		it("documents what toJSON() returns, with the format of dates", async () => {
			const document = await generateFrom(
				`class Price {
					#cents = 100;
					currency = "EUR";
					toJSON() { return { amount: this.#cents / 100, validFrom: new Date() }; }
				}
				class Slug { value = "a"; toJSON() { return this.value; } }
				declare const product: {
					price: Price;
					slug: Slug;
					soldAt?: Date | null;
					restocks: Record<string, Date>;
				};
				export const router = {
					product: route.get("/product").handler(() => product),
					now: route.get("/now").handler(() => new Date()),
				};`,
			);
			const date = { type: "string", format: "date-time" };
			expect(bodySchemaOf(document, "/now")).toEqual(date);
			expect(bodySchemaOf(document, "/product")).toEqual({
				type: "object",
				properties: {
					price: {
						type: "object",
						properties: {
							amount: { type: "number", format: "double" },
							validFrom: date,
						},
						required: ["amount", "validFrom"],
					},
					slug: { type: "string" },
					soldAt: { anyOf: [date, { type: "null" }] },
					restocks: { type: "object", additionalProperties: date },
				},
				required: ["price", "slug", "restocks"],
			});
		});

		it("converts to the schemas of OpenAPI 3.0, with path aliases", async () => {
			const document = await generateFrom(
				`import type { User } from "#models";
				declare const post: { pinned: true | null; author: User | null; range: [number, string] };
				export const api = { get: route.get("/").handler(() => post) };`,
				{ exportName: "api", openapi: "3.0.3" },
			);
			expect(bodySchemaOf(document, "/")?.properties).toEqual({
				pinned: { type: "boolean", enum: [true, null], nullable: true },
				author: {
					nullable: true,
					allOf: [{ $ref: "#/components/schemas/User" }],
				},
				range: {
					type: "array",
					items: {
						anyOf: [{ type: "number", format: "double" }, { type: "string" }],
					},
					minItems: 2,
					maxItems: 2,
				},
			});
		});
	});
});
