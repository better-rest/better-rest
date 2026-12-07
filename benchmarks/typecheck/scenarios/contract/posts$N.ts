import { implement } from "@better-rest/server";
import { contract$N } from "./contract$N.ts";

type Post = { id: string; title: string; body: string; score$N: number };
const store = new Map<string, Post>();

const posts = implement(contract$N)
	.$context<{ headers: Headers }>()
	.use(({ context, next }) =>
		next({ context: { user: context.headers.get("authorization") } }),
	);

export const posts$N = {
	list: posts.list.handler(({ query }) =>
		[...store.values()].slice(0, query.limit),
	),
	get: posts.get.handler(({ params, errors }) => {
		const post = store.get(params.id);
		if (!post) throw errors.POST_NOT_FOUND();
		return post;
	}),
	create: posts.create.handler(({ body, respond }) => {
		const post = { id: crypto.randomUUID(), ...body };
		store.set(post.id, post);
		return respond(post, { status: 201 });
	}),
	update: posts.update.handler(({ params, body, errors }) => {
		if (!store.has(params.id)) throw errors.POST_NOT_FOUND();
		const post = { id: params.id, ...body };
		store.set(post.id, post);
		return post;
	}),
};
