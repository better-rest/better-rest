import { client } from "./client.ts";

export async function run(id: string) {
	const posts = client.contract$N;
	const list = await posts.list({ query: { limit: 5 } });
	const post = await posts.get({ params: { id } });
	const created = await posts.create({ body: { ...post.body, title: "Copy" } });
	const updated = await posts.update({ params: { id }, body: created.body });
	return [list.body.length, updated.body.score$N];
}
