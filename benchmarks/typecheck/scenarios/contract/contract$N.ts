import { route } from "@better-rest/core";
import * as z from "zod";

const post = z.object({
	id: z.string(),
	title: z.string(),
	body: z.string(),
	score$N: z.number(),
});
const input = post.omit({ id: true });

export const contract$N = {
	list: route
		.get("/posts$N")
		.query(z.object({ limit: z.coerce.number().optional() }))
		.response(z.array(post)),
	get: route
		.get("/posts$N/:id")
		.response(post)
		.error("POST_NOT_FOUND", { status: 404 }),
	create: route.post("/posts$N").body(input).response(post, { status: 201 }),
	update: route
		.put("/posts$N/:id")
		.params(z.object({ id: z.string() }))
		.body(input)
		.response(post)
		.error("POST_NOT_FOUND", { status: 404 }),
};
