// The landing page's code samples. They match the examples on the docs
// introduction, without its twoslash setup.

export const install = "bun add @better-rest/core @better-rest/server zod";

export const heroRouter = `import { route } from "@better-rest/server";
import * as z from "zod";

const get = route
	.get("/posts/:id")
	.params(z.object({ id: z.string() }))
	.error("POST_NOT_FOUND", { status: 404 })
	.handler(({ params, errors }) => {
		const post = findPost(params.id);
		if (!post) throw errors.POST_NOT_FOUND();
		return post;
	});

export const router = { posts: { get } };`;

export const heroClient = `const response = await client.posts.get({
	params: { id: "post_1" },
});

const title = response.body.title; // string`;

export const routes = `// POST /posts/create, JSON body, 200 result.
const create = route
	.body(z.object({ title: z.string(), body: z.string() }))
	.handler(({ body: { title, body } }) => createPost(title, body));

// GET /posts/:id with params, an error, and a response header.
const get = route
	.get("/posts/:id")
	.params(z.object({ id: z.string() }))
	.error("POST_NOT_FOUND", { status: 404 })
	.handler(({ params, errors }) => {
		const post = findPost(params.id);
		if (!post) throw errors.POST_NOT_FOUND();
		return respond(post, { headers: { "x-powered-by": "better-rest" } });
	});

export const router = { posts: { create, get } };`;

export const client = `import { createClient } from "@better-rest/core";
// getContract() runs extractContract(router) at build time.
import { getContract } from "./contract.ts" with { type: "macro" };

const client = createClient(getContract(), { origin: "http://localhost:3000" });

const created = await client.posts.create({
	body: { title: "Hello", body: "First post" },
});
const response = await client.posts.get({ params: { id: created.body.id } });

console.log(response.body.title);`;

export const tanstackQuery = `import { createTanstackQueryUtils } from "@better-rest/tanstack-query";
import { useMutation, useQuery } from "@tanstack/react-query";

const queryUtils = createTanstackQueryUtils(client);

const post = useQuery(
	queryUtils.posts.get.queryOptions({ request: { params: { id: "post_1" } } }),
);
const create = useMutation(queryUtils.posts.create.mutationOptions());

create.mutate({ body: { title: "Hello", body: "First post" } });`;

export const tools = `import { createToolsFromRoutes } from "@better-rest/server";
import { router } from "./router.ts";

// posts_create and posts_get, to register on an MCP server or an agent SDK.
export const tools = createToolsFromRoutes(router);`;

export const http = `GET /posts/post_1 HTTP/1.1

HTTP/1.1 200 OK
Content-Type: application/json
X-Powered-By: better-rest

{ "id": "post_1", "title": "Hello", "body": "First post" }

GET /posts/missing HTTP/1.1

HTTP/1.1 404 Not Found
Content-Type: application/json

{ "code": "POST_NOT_FOUND", "message": "POST_NOT_FOUND" }`;

export const mistakes = `const response = await client.posts.get({
	params: { postId: "post_1" }, // [!code error]
	// 'postId' does not exist in type '{ id: string; }'.
});

console.log(response.body.titel); // [!code error]
// Property 'titel' does not exist. Did you mean 'title'?`;

export const sharedLogic = `const authenticated = route
	.$context<{ headers: Headers }>()
	.error("UNAUTHORIZED", { status: 401 })
	.use(({ context, errors, next }) => {
		const user = context.headers.get("authorization");
		if (!user) throw errors.UNAUTHORIZED();
		return next({ context: { user } });
	});

const me = authenticated
	.get("/me")
	.handler(({ context }) => context.user);`;

// One paragraph, which the page wraps.
export const agentPrompt = `Help me with better-rest, type-safe REST APIs for TypeScript, used as a framework or as a library in one. Before writing code, read its cheatsheet: node_modules/@better-rest/server/README.md if it's installed, since it matches that version, or else https://better-rest.dev/docs/cheatsheet.md. The other docs are listed at https://better-rest.dev/llms.txt. For later sessions, suggest noting where the installed cheatsheet is in this project's agent instructions, such as AGENTS.md.`;
