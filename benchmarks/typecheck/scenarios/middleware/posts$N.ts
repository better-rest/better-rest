import * as z from "zod";
import { authenticated, base, Forbidden, requireRole } from "./bases.ts";

const post = z.object({
	id: z.string(),
	title: z.string(),
	body: z.string(),
	rank$N: z.number(),
});
type Post = z.infer<typeof post>;
const store = new Map<string, Post>();

const withPost = authenticated
	.params(z.object({ id: z.string() }))
	.error("POST_NOT_FOUND", { status: 404 })
	.use(({ params, errors, next }) => {
		const post = store.get(params.id);
		if (!post) throw errors.POST_NOT_FOUND();
		return next({ context: { post } });
	});

export const posts$N = {
	list: base
		.get("/posts$N")
		.meta({ access: "public" })
		.handler(({ context }) => ({
			items: [...store.values()],
			requestId: context.requestId,
		})),
	get: withPost
		.get("/posts$N/:id")
		.meta({ access: "signed-in" })
		.handler(({ context }) => context.post),
	update: withPost
		.patch("/posts$N/:id")
		.meta({ access: "posts:write" })
		.error(Forbidden)
		.use(requireRole)
		.body(post.omit({ id: true }).partial())
		.handler(({ context, body }) => ({
			...context.post,
			...body,
			editor: context.user.name,
		})),
	remove: authenticated
		.error(Forbidden)
		.use(requireRole)
		.delete("/posts$N/:id")
		.meta({ access: "posts:write" })
		.handler(({ params, context, respond }) => {
			store.delete(params.id + context.user.id);
			return respond(undefined, { status: 204 });
		}),
};
