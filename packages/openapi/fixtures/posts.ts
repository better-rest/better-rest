import { noBody, route, type } from "@better-rest/server";
import type { Comment, Draft, Page, Post } from "./models.ts";
import { authenticated } from "./base.ts";

declare const post: Post;
declare const page: Page<Post>;
declare const comments: Comment[];
declare const draft: Draft;
declare const isNew: boolean;

export const posts = {
	list: route.get("/posts").handler(() => page),
	get: route.get("/posts/:id").handler(() => post),
	// Values: the array can have any length, and the header and `saved` any value.
	save: authenticated.put("/posts/:id").handler(({ context, respond }) =>
		isNew
			? respond(
					{ saved: true, authors: [context.user] },
					{
						status: 201,
						headers: { location: "/posts/1" },
					},
				)
			: respond(undefined, { status: 204 }),
	),
	preview: route
		.get("/posts/:id/preview")
		.handler(() => (isNew ? { state: "ready", draft } : { state: "missing" })),
	comments: route.get("/posts/:id/comments").handler(() => comments),
	// The definition wins over the handler's type.
	remove: route
		.delete("/posts/:id")
		.response(noBody())
		.handler(() => {}),
	count: route
		.get("/posts/count")
		.response(type<number>())
		.handler(() => 1),
};
