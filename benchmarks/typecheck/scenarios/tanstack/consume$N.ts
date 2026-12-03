import { MutationObserver, QueryClient } from "@tanstack/query-core";
import { queryUtils } from "./client.ts";

const posts = queryUtils.posts$N;
const queryClient = new QueryClient();

export async function run(id: string) {
	const titles: string[] = await queryClient
		.fetchQuery(
			posts.list.queryOptions({
				request: { query: { limit: 10 } },
				select: (response) => response.body.items.map((post) => post.title),
			}),
		)
		.then((response) => response.body.items.map((post) => post.title));

	const post = await queryClient.ensureQueryData(
		posts.get.queryOptions({ request: { params: { id } } }),
	);
	const cached = queryClient.getQueryData(
		posts.get.queryKey({ params: { id } }),
	);

	const pages = await queryClient.fetchInfiniteQuery(
		posts.list.infiniteQueryOptions({
			initialPageParam: undefined as string | undefined,
			request: (cursor) => ({ query: { cursor } }),
			getNextPageParam: (page) => page.body.next ?? undefined,
		}),
	);

	const create = new MutationObserver(
		queryClient,
		posts.create.mutationOptions({
			onSuccess: () =>
				queryClient.invalidateQueries({ queryKey: posts.list.key() }),
		}),
	);
	const created = await create.mutate({
		body: { ...post.body, title: "Copy" },
	});

	const update = new MutationObserver(
		queryClient,
		posts.update.mutationOptions(),
	);
	await update.mutate({ params: { id }, body: { published: true } });

	const { status } = await posts.remove.fetch({ params: { id } });
	return { titles, cached, pages, created, status };
}
