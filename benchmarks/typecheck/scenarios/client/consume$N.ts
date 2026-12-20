import {
	isRouteError,
	safe,
	type InferClientError,
	type InferClientRequest,
	type InferClientResponse,
} from "@better-rest/core";
import { client } from "./client.ts";

const posts = client.posts$N;

export type Requests = InferClientRequest<typeof posts>;
export type Responses = InferClientResponse<typeof posts>;
export type Errors = InferClientError<typeof posts>;

export async function run(id: string) {
	const list = await posts.list({ query: { limit: 10 } });
	const titles: string[] = list.body.items.map((post) => post.title);

	const { data, error } = await safe(posts.get({ params: { id } }));
	if (isRouteError(error, "POST_NOT_FOUND")) return error.data.id;
	if (error) throw error;

	const created = await posts.create({
		body: { ...data.body, title: "Copy" },
	});
	const location: string = created.headers.location;

	const updated = await posts.update({
		params: { id: created.body.id },
		body: { published: true },
	});
	const views: number = updated.body.views$N;

	const removed = await posts.remove({ params: { id } });
	const status: 204 = removed.status;
	return { titles, location, views, status };
}
