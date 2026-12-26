import { createApp, respond, route, sseEvent, type } from "@better-rest/server";
import * as z from "zod";

const post = z.object({
	id: z.number(),
	title: z.string(),
	published: z.boolean(),
	tags: z.array(z.string()),
});

const cookies = ["session=abc; HttpOnly", "theme=dark"];

const user = { id: 1, name: "bun", roles: ["admin", "user"] };

const posts = new Map<string, z.infer<typeof post>>();

export const routes = {
	ready: route.get("/ready").handler(() => ({ ok: true })),
	auth: route
		.useBeforeValidation(({ request, next }) => {
			const token = request.headers.get("authorization");
			return next({ context: { token } });
		})
		.get("/auth")
		.handler(({ context }) => ({ token: context.token })),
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
		.use(({ next }) => next({ context: { user } }))
		.get("/middleware")
		.handler(({ context }) => context.user),
	middlewareBeforeValidation: route
		.useBeforeValidation(({ next }) => next())
		.useBeforeValidation(({ next }) => next({ context: { user } }))
		.get("/middleware/before")
		.handler(({ context }) => context.user),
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
	// Each of these adds something to a plain response, such as a header.
	textHeader: route.get("/text/header").handler(() =>
		respond("Hello, World!", {
			headers: { "content-type": "text/plain", "x-powered-by": "benchmark" },
		}),
	),
	textCookies: route.get("/text/cookies").handler(() =>
		respond("Hello, World!", {
			headers: { "content-type": "text/plain" },
			cookies,
		}),
	),
	textEmpty: route
		.get("/text/empty")
		.handler(() => respond("", { headers: { "content-type": "text/plain" } })),
	html: route
		.get("/html")
		.handler(() =>
			respond("<p>Hello</p>", { headers: { "content-type": "text/html" } }),
		),
	jsonHeader: route
		.get("/json/header")
		.handler(() => respond({ ok: true }, { headers: { etag: '"1"' } })),
	jsonCookies: route
		.get("/json/cookies")
		.handler(() => respond({ ok: true }, { cookies })),
	problemJson: route
		.get("/json/problem")
		.handler(() =>
			respond(
				{ ok: true },
				{ headers: { "content-type": "application/problem+json" } },
			),
		),
	noContent: route
		.get("/no-content")
		.handler(() =>
			respond(undefined, { status: 204, headers: { etag: '"1"' } }),
		),
	errorHeader: route
		.get("/error/header")
		.error("RATE_LIMITED", {
			status: 429,
			headers: type<{ "retry-after": string }>(),
		})
		.handler(({ errors }): string => {
			throw errors.RATE_LIMITED({ headers: { "retry-after": "1" } });
		}),
	namedEvents: route.get("/stream/named").handler(async function* () {
		for (let id = 1; id <= 3; id++)
			yield sseEvent(
				{ id, title: `Post ${id}`, body: "Hello" },
				{ id: String(id), event: "post" },
			);
	}),
};

// Served only when `BENCH_CONTEXT` is set, so the other cases run without a
// context function.
export const contextRoutes = {
	context: route
		.$context<{ user: typeof user }>()
		.get("/context")
		.handler(({ context }) => context.user),
};
export const context = () => ({ user });
export const servesContext = process.env.BENCH_CONTEXT === "1";

export default servesContext
	? createApp({ ...routes, ...contextRoutes }, { context })
	: createApp(routes);

// The CPU profile is written on exit, which a signal skips.
process.on("SIGTERM", () => process.exit());
