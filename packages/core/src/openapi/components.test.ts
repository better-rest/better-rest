import { Validator } from "@seriousme/openapi-schema-validator";
import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { scope } from "arktype";
import * as v from "valibot";
import { z } from "zod";
import { contractRoute } from "../contract/routeBuilder.ts";
import { sse } from "../contract/sse.ts";
import type { StandardSchemaV1 } from "../standard-schema/index.ts";
import { type } from "../standard-schema/type.ts";
import { createOpenApiDocument } from "./document.ts";

type Category = { name: string; children: Category[] };

const zodCategory = z.object({
	name: z.string(),
	get children() {
		return z.array(zodCategory);
	},
});
const valibotCategory: v.GenericSchema<Category> = v.object({
	name: v.string(),
	children: v.array(v.lazy(() => valibotCategory)),
});
const arktypeCategory = scope({
	category: { name: "string", children: "category[]" },
}).export().category;

const versions = ["3.2.1", "3.1.1", "3.0.3"] as const;

// One schema in every place a route has one.
const routesWith = (
	fields: StandardSchemaV1<{ slug: string }>,
	body: StandardSchemaV1<object>,
) => ({
	create: contractRoute
		.post("/:slug")
		.params(fields)
		.query(fields)
		.headers(fields)
		.body(body)
		.response(body, { headers: fields })
		.error("TAKEN", { status: 409, data: body, headers: fields }),
	events: contractRoute.get("/events").response(sse(body)),
});

describe("components", () => {
	// A described reference has siblings, which Zod wraps for OpenAPI 3.0.
	const fieldsWith = (named: boolean) => {
		const name = <T extends z.ZodType>(schema: T, id: string) =>
			named ? schema.meta({ id }) : schema;
		return name(
			z.object({
				slug: name(z.string(), "Slug").describe("A slug."),
				tags: name(z.array(z.string()), "Tag<a/b>").describe("Tags."),
				"content-type": name(z.literal("text/csv"), "Csv").describe("CSV."),
			}),
			"Fields",
		);
	};

	describe.each(versions)("OpenAPI %s", (openapi) => {
		it.each([
			["Zod", zodCategory],
			["a named Zod", zodCategory.meta({ id: "Category" })],
			["Valibot", toStandardJsonSchema(valibotCategory)],
			["ArkType", arktypeCategory],
		])("is valid with %s schema that contains itself", async (_name, body) => {
			const document = createOpenApiDocument(
				routesWith(fieldsWith(true), body as StandardSchemaV1<object>),
				{ openapi },
			);
			expect(
				await new Validator().validate({ ...structuredClone(document) }),
			).toMatchObject({ valid: true });
		});

		it("documents named schemas like unnamed ones", () => {
			const documentOf = (named: boolean) => {
				const fields = fieldsWith(named);
				return createOpenApiDocument(routesWith(fields, fields), { openapi });
			};
			const { paths, components } = documentOf(true);
			const schemas = components!.schemas as Record<string, unknown>;
			const inline = (value: unknown): unknown =>
				JSON.parse(JSON.stringify(value), (_key, child) => {
					const { $ref, allOf, id: _id, ...rest } = Object(child);
					if (allOf?.length === 1) return { ...allOf[0], ...rest };
					return typeof $ref === "string"
						? {
								...(inline(schemas[$ref.split("/").at(-1)!]) as object),
								...rest,
							}
						: child;
				});
			expect(inline(paths)).toEqual(documentOf(false).paths);
		});
	});

	it("names the schemas of responses, and adds a suffix to others with the name", () => {
		const post = z
			.object({ title: z.string().default("") })
			.meta({ id: "Post" });
		const user = z.string().meta({ id: "User" });
		const { components } = createOpenApiDocument(
			{
				create: contractRoute
					.post("/posts")
					.body(post)
					.response(z.tuple([post, user])),
			},
			{ components: { schemas: { User: { type: "integer" } } } },
		);
		expect(Object.keys(components!.schemas!).sort()).toEqual([
			"Post",
			"PostInput",
			"User",
			"User2",
		]);
		expect(components!.schemas).toMatchObject({
			Post: { required: ["title"] },
			User: { type: "integer" },
		});
	});

	it("keeps schemas apart that differ only in what they reference", () => {
		const postBy = (author: z.ZodType) =>
			z.object({ author: author.meta({ id: "User" }) }).meta({ id: "Post" });
		const { components } = createOpenApiDocument({
			first: contractRoute.get("/first").response(postBy(z.string())),
			second: contractRoute.get("/second").response(postBy(z.number())),
		});
		expect(components!.schemas).toMatchObject({
			Post: { properties: { author: { $ref: "#/components/schemas/User" } } },
			User: { type: "string" },
			Post2: { properties: { author: { $ref: "#/components/schemas/User2" } } },
			User2: { type: "number" },
		});
	});

	it("names recursive schemas without an id by their title", () => {
		const comment: z.ZodType = z
			.object({ replies: z.lazy(() => z.array(comment)) })
			.meta({ title: "Comment" });
		const { paths, components } = createOpenApiDocument({
			titled: contractRoute.get("/titled").response(comment),
			untitled: contractRoute.get("/untitled").response(zodCategory),
		});
		expect(Object.keys(components!.schemas!)).toEqual(["Comment", "Schema"]);
		expect(paths["/untitled"]?.get?.responses[200]?.content).toEqual({
			"application/json": { schema: { $ref: "#/components/schemas/Schema" } },
		});
	});

	it("keeps references of a schemaConverter to the user's components", () => {
		const $ref = "#/components/schemas/Post";
		const { paths } = createOpenApiDocument(
			{ get: contractRoute.get("/").response(type<string>()) },
			{
				schemaConverter: () => ({ $ref }),
				components: { schemas: { Post: { type: "string" } } },
			},
		);
		expect(paths["/"]?.get?.responses[200]?.content).toEqual({
			"application/json": { schema: { $ref } },
		});
	});
});
