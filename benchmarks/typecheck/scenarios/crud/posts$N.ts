import { route } from "@better-rest/server";
import * as z from "zod";

const post = z.object({
	id: z.string(),
	title: z.string(),
	body: z.string(),
	tags: z.array(z.string()),
	published: z.boolean(),
	views$N: z.number(),
});

type Post = z.infer<typeof post>;

const input = post.omit({ id: true });

const store = new Map<string, Post>();

export const posts$N = {
	list: route
		.get("/posts$N")
		.query(
			z.object({
				cursor: z.string().optional(),
				limit: z.coerce.number().default(20),
				tag: z.string().optional(),
			}),
		)
		.handler(({ query }) => {
			const items = [...store.values()]
				.filter((post) => !query.tag || post.tags.includes(query.tag))
				.slice(0, query.limit);
			return { items, next: items.at(-1)?.id ?? null };
		}),
	get: route
		.get("/posts$N/:id")
		.error("POST_NOT_FOUND", {
			status: 404,
			data: z.object({ id: z.string() }),
		})
		.handler(({ params, errors }) => {
			const post = store.get(params.id);
			if (!post) throw errors.POST_NOT_FOUND({ data: { id: params.id } });
			return post;
		}),
	create: route
		.post("/posts$N")
		.headers(z.object({ authorization: z.string() }))
		.body(input)
		.handler(({ body, respond }) => {
			const post = { id: crypto.randomUUID(), ...body };
			store.set(post.id, post);
			return respond(post, {
				status: 201,
				headers: { location: `/posts$N/${post.id}` },
			});
		}),
	update: route
		.patch("/posts$N/:id")
		.params(z.object({ id: z.string() }))
		.body(input.partial())
		.response(post)
		.error("POST_NOT_FOUND", { status: 404 })
		.handler(({ params, body, errors }) => {
			const current = store.get(params.id);
			if (!current) throw errors.POST_NOT_FOUND();
			const post = { ...current, ...body };
			store.set(post.id, post);
			return post;
		}),
	remove: route.delete("/posts$N/:id").handler(({ params, respond }) => {
		store.delete(params.id);
		return respond(undefined, { status: 204 });
	}),
};
