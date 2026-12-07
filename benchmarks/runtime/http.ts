import { createApp, respond, route, type } from "@better-rest/server";
import * as z from "zod";
import { fetchStacks, stackName } from "./interceptors.ts";

const post = z.object({
	id: z.number(),
	title: z.string(),
	published: z.boolean(),
	tags: z.array(z.string()),
});

const posts = new Map<string, z.infer<typeof post>>();

export const routes = {
	ready: route.get("/ready").handler(() => ({ ok: true })),
	stream: route.get("/stream").handler(async function* () {
		for (let id = 1; id <= 3; id++)
			yield { id, title: `Post ${id}`, body: "Hello" };
	}),
	text: route
		.get("/")
		.static(
			respond("Hello, World!", { headers: { "content-type": "text/plain" } }),
		),
	query: route
		.get("/id/:id")
		.query(type<{ name: string }>())
		.handler(({ params, query }) =>
			respond(`${params.id} ${query.name}`, {
				headers: { "content-type": "text/plain", "x-powered-by": "benchmark" },
			}),
		),
	jsonBody: route
		.post("/json")
		.body(type<unknown>())
		.handler(({ body }) => body),
	middleware: route
		.use(({ next }) => next())
		.use(({ next }) =>
			next({
				context: { user: { id: 1, name: "bun", roles: ["admin", "user"] } },
			}),
		)
		.get("/middleware")
		.handler(({ context }) => context.user),
	// Validates every request segment and a defined response with headers.
	validated: route
		.put("/posts/:id")
		.params(z.object({ id: z.coerce.number() }))
		.query(z.object({ notify: z.enum(["yes", "no"]).optional() }))
		.headers(z.object({ authorization: z.string() }))
		.body(post.omit({ id: true }))
		.response(post, { headers: z.object({ etag: z.string() }) })
		.handler(async ({ params, body, respond }) =>
			respond({ id: params.id, ...body }, { headers: { etag: '"1"' } }),
		),
	// A defined error with validated data, since no post is stored.
	error: route
		.get("/posts/:id")
		.error("POST_NOT_FOUND", {
			status: 404,
			data: z.object({ id: z.string() }),
		})
		.handler(({ params, errors }) => {
			const stored = posts.get(params.id);
			if (!stored) throw errors.POST_NOT_FOUND({ data: { id: params.id } });
			return stored;
		}),
};

const interceptors = fetchStacks[stackName];
if (!interceptors) throw new Error(`Unknown BENCH_STACK ${stackName}.`);

export default createApp(routes, { interceptors });
