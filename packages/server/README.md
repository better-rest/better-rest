# better-rest

Type-safe REST APIs, for developers and agents. Write a route once, and it's a
validated HTTP endpoint, a typed client call, TanStack Query options, an
OpenAPI operation and a tool for MCP servers and agent SDKs. Each section
below is a common task with a complete example. The
[documentation](https://better-rest.vercel.app/docs/quickstart) covers the rest,
and [llms.txt](https://better-rest.vercel.app/llms.txt) lists it for agents.

- [`@better-rest/server`](https://npmx.dev/package/@better-rest/server): routes and
  serving. Server code, including tests, only needs this package.
- [`@better-rest/core`](https://npmx.dev/package/@better-rest/core): the client,
  contracts and OpenAPI. Client code imports this package.
- [`@better-rest/tanstack-query`](https://npmx.dev/package/@better-rest/tanstack-query):
  TanStack Query options and keys.

## Contents

- [Hello World](#hello-world)
- [Methods and Paths](#methods-and-paths)
- [Request Validation](#request-validation)
- [Status, Headers and Cookies](#status-headers-and-cookies)
- [Defined Responses](#defined-responses)
  - [No Content Responses](#no-content-responses)
- [Raw and Static Responses](#raw-and-static-responses)
- [HTTP Behavior](#http-behavior)
- [Errors](#errors)
- [Shared Errors](#shared-errors)
- [Middleware, Context and Metadata](#middleware-context-and-metadata)
- [Type Helpers](#type-helpers)
- [Server-Sent Events](#server-sent-events)
- [Interceptors](#interceptors)
- [Node](#node)
- [Frameworks](#frameworks)
- [Calling Routes](#calling-routes)
  - [Browser Clients](#browser-clients)
  - [Client Options](#client-options)
  - [TanStack Query](#tanstack-query)
  - [Local Calls](#local-calls)
- [Testing](#testing)
- [Contract-first](#contract-first)
- [OpenAPI](#openapi)
- [MCP Tools](#mcp-tools)

## Hello World

Define a route, serve it, and call it with a typed client. Here the client
calls the app in the same process, which is also how you test it.

[Quickstart](https://better-rest.vercel.app/docs/quickstart)

```ts
import { createApp, createClient, route } from "@better-rest/server";

const router = {
	hello: route.get("/hello").handler(() => ({ message: "Hello" })),
};

const app = createApp(router); // `export default app` to serve it on Bun, Deno or Workers

const client = createClient(router, {
	origin: "http://localhost",
	fetch: app.fetch,
});
const { status, body } = await client.hello();
console.log(status, body.message); // 200 "Hello", typed from the handler
```

## Methods and Paths

A route without a method is a `POST`. A route without a path gets its path
from its keys in the route tree. `:name` segments are string params.

[Route Builder](https://better-rest.vercel.app/docs/route-builder#method-and-path)

```ts
import { route } from "@better-rest/server";
import * as z from "zod";

const base = route.prefix("/api");

export const router = {
	posts: {
		list: base
			.get("/posts")
			.handler(() => [{ id: "1", title: "Hello", body: "First post" }]), // GET /api/posts
		get: base.get("/posts/:id").handler(({ params }) => ({ id: params.id })), // params.id: string
		create: base
			.body(z.object({ title: z.string(), body: z.string() }))
			.handler(({ body }) => ({ id: "2", title: body.title, body: body.body })), // POST /api/posts/create
	},
};
```

## Request Validation

Requests are validated before the handler runs, with any Standard Schema such
as Zod, Valibot or ArkType. An invalid request gets a `400`. Params, query and
headers arrive as strings, so their schemas coerce.

A handler receives the validated `params`, `query`, `headers` and `body`, the
`context`, the `route` with its metadata, the defined `errors`, and `respond()`
for statuses, headers and cookies. To read the native `Request`, put it in the
context.

[Validation](https://better-rest.vercel.app/docs/http-behavior/validation) and
[Handler Arguments](https://better-rest.vercel.app/docs/route-builder#handler-arguments)

```ts
import { route } from "@better-rest/server";
import * as z from "zod";

const search = route
	.get("/users/:id/posts")
	.params(z.object({ id: z.coerce.number() }))
	.query(z.object({ sort: z.enum(["new", "top"]).optional() }))
	.headers(z.object({ "x-request-id": z.string() }))
	.handler(({ params, query, headers }) => ({
		userId: params.id, // number
		sort: query.sort ?? "new",
		requestId: headers["x-request-id"],
	}));
```

## Status, Headers and Cookies

Return the body, or `respond()` to also set the status, headers or cookies.

[Responses](https://better-rest.vercel.app/docs/route-builder#responses)

```ts
import { createApp, createClient, route } from "@better-rest/server";
import * as z from "zod";

const create = route
	.post("/posts")
	.body(z.object({ title: z.string(), body: z.string() }))
	.handler(({ body, respond }) => {
		const post = {
			id: crypto.randomUUID(),
			title: body.title,
			body: body.body,
		};
		return respond(post, {
			status: 201,
			headers: { location: `/posts/${post.id}` },
			cookies: ["draft=; Max-Age=0"],
		});
	});

const router = { create };

const app = createApp(router);
const client = createClient(router, {
	origin: "http://localhost",
	fetch: app.fetch,
});

const { status, headers } = await client.create({
	body: { title: "Hello", body: "First post" },
});
console.log(status, headers.location); // 201 "/posts/..."
```

## Defined Responses

By default, the response type is inferred from the handler. Define responses
with `.response()` to validate them and document them in OpenAPI.

[Defined Responses](https://better-rest.vercel.app/docs/route-builder#defined-responses)

```ts
import { route } from "@better-rest/server";
import * as z from "zod";

const post = z.object({ id: z.string(), title: z.string(), body: z.string() });

const create = route
	.post("/posts")
	.body(z.object({ title: z.string(), body: z.string() }))
	.response(post, { status: 201 })
	.handler(({ body, respond }) =>
		respond({ id: crypto.randomUUID(), ...body }, { status: 201 }),
	);
```

### No Content Responses

Define a response without a body with `noBody()`. The status defaults to `204`.

[No Content Responses](https://better-rest.vercel.app/docs/route-builder#no-content-responses)

```ts
import { noBody, route } from "@better-rest/server";

const remove = route
	.delete("/posts/:id")
	.response(noBody())
	.handler(({ params }) => console.log(`Deleted ${params.id}`));
```

## Raw and Static Responses

Return a Fetch `Response` for what the builder can't describe, such as a
redirect. Declare it with `raw()` to describe it in OpenAPI. Use `.static()`
for a response that never changes; it's built once at startup.

[Raw Responses](https://better-rest.vercel.app/docs/route-builder#raw-responses)

```ts
import { raw, route } from "@better-rest/server";

const download = route
	.get("/images/:id")
	.response(raw(), { description: "Redirects to the image on the CDN" })
	.handler(({ params }) =>
		Response.redirect(`https://cdn.example.com/${params.id}`, 302),
	);

const health = route.get("/health").static({ ok: true });
```

## HTTP Behavior

Plain data is sent as JSON, and files, bytes and forms as they are. To send
text in another format, set its `content-type`. Each side reads a body by that
header: JSON is parsed, text is a string, forms are `FormData` or
`URLSearchParams`, and anything else is a `Blob`. Arrays in a query are sent as
`key[]` keys.

A route accepts JSON and `multipart/form-data`, and answers other types with a
`415` unless its headers schema declares them. A response that fails its schema
is a server bug, so the client gets a `500` without the validation issues.

[Wire Format](https://better-rest.vercel.app/docs/http-behavior/wire-format) and
[Validation](https://better-rest.vercel.app/docs/http-behavior/validation)

```ts
import { createApp, createClient, route } from "@better-rest/server";
import * as z from "zod";

const router = {
	export: route
		.get("/posts.csv")
		.query(z.object({ tags: z.array(z.string()) }))
		.handler(({ query, respond }) =>
			respond(`id,title,tags\n1,Hello,${query.tags.join(" ")}`, {
				headers: { "content-type": "text/csv" },
			}),
		),
	upload: route
		.post("/images")
		.body(z.instanceof(FormData))
		.handler(({ body }) => ({ count: body.getAll("image").length })),
};

const app = createApp(router);
const client = createClient(router, {
	origin: "http://localhost",
	fetch: app.fetch,
});

// GET /posts.csv?tags[]=news&tags[]=release
const csv = await client.export({ query: { tags: ["news", "release"] } });
console.log(csv.body); // "id,title,tags\n1,Hello,news release"

const form = new FormData();
form.set("image", new Blob(["..."], { type: "image/png" }), "cover.png");
const uploaded = await client.upload({ body: form }); // multipart/form-data
console.log(uploaded.body.count); // 1
```

## Errors

Handlers throw errors. The client types each error the route defines, with its
code and `data`.

[Errors](https://better-rest.vercel.app/docs/errors)

```ts
import {
	createApp,
	createClient,
	isRouteError,
	route,
	safe,
} from "@better-rest/server";
import * as z from "zod";

const posts = new Map([["1", { id: "1", title: "Hello", body: "First post" }]]);

const router = {
	get: route
		.get("/posts/:id")
		.error("POST_NOT_FOUND", {
			status: 404,
			data: z.object({ id: z.string() }),
		})
		.handler(({ params, errors }) => {
			const post = posts.get(params.id);
			if (!post) throw errors.POST_NOT_FOUND({ data: { id: params.id } });
			return post;
		}),
};

const app = createApp(router);
const client = createClient(router, {
	origin: "http://localhost",
	fetch: app.fetch,
});

const { error, data } = await safe(client.get({ params: { id: "2" } }));
if (isRouteError(error, "POST_NOT_FOUND")) console.log(error.data.id); // "2"
else if (error) throw error;
else console.log(data.body.title);
```

## Shared Errors

`routeError()` defines an error once. Throw it from any code, and add it to
the routes that can throw it.

[Errors Outside Handlers](https://better-rest.vercel.app/docs/errors#outside-handlers)

```ts
import { route, routeError } from "@better-rest/server";
import * as z from "zod";

const PostNotFound = routeError("POST_NOT_FOUND", {
	status: 404,
	data: z.object({ id: z.string() }),
});

const posts = new Map([["1", { id: "1", title: "Hello", body: "First post" }]]);

const findPost = (id: string) => {
	const post = posts.get(id);
	if (!post) throw new PostNotFound({ data: { id } });
	return post;
};

const get = route
	.get("/posts/:id")
	.error(PostNotFound)
	.handler(({ params }) => findPost(params.id));
```

## Middleware, Context and Metadata

Middleware runs around the handler and passes values to it through `context`.
It receives the same arguments as the handler, plus `next`. Its types come from
what the route declares before it. The server provides the initial context, and
metadata lets shared middleware treat each route differently.

[Middleware and Context](https://better-rest.vercel.app/docs/middleware)

```ts
import { createApp, route } from "@better-rest/server";

const base = route
	.$meta<{ access: "public" | "signed-in" }>()
	.$context<{ headers: Headers }>() // provided by the app below
	.error("UNAUTHORIZED", { status: 401 })
	.use(({ route, context, errors, next }) => {
		const user = context.headers.get("authorization");
		if (!user && route.meta?.access !== "public") throw errors.UNAUTHORIZED();
		return next({ context: { user } });
	});

const router = {
	health: base
		.get("/health")
		.meta({ access: "public" })
		.handler(() => "ok"),
	me: base
		.get("/me")
		.meta({ access: "signed-in" })
		.handler(({ context }) => context.user), // string | null
};

export default createApp(router, {
	context: (request) => ({ headers: request.headers }), // or an object, such as { db }
});
```

## Type Helpers

These types are inferred from a route. Use them to write a handler or a
service in another place than the route, or to type client code. Each one also
accepts a route tree and returns a tree of types, except `InferClientError`,
which returns one union of the errors of all its routes.

[Type Helpers](https://better-rest.vercel.app/docs/route-builder#type-helpers)
and [Client Type Helpers](https://better-rest.vercel.app/docs/client/fetch-client#type-helpers)

```ts
import type {
	ClientFor,
	InferClientError,
	InferClientErrors,
	InferClientRequest,
	InferClientResponse,
	InferClientStreamData,
} from "@better-rest/core";
import {
	route,
	type InferServerHandler,
	type InferServerRequest,
	type InferServerResponse,
} from "@better-rest/server";
import * as z from "zod";

const post = z.object({ id: z.string(), title: z.string(), body: z.string() });

const updateDefinition = route
	.patch("/posts/:id")
	.body(z.object({ title: z.string(), body: z.string() }))
	.response(post)
	.error("POST_NOT_FOUND", { status: 404 });

/** The full handler signature. */
const updatePost: InferServerHandler<typeof updateDefinition> = ({
	params,
	body,
}) => ({ id: params.id, ...body });

const router = {
	posts: { update: updateDefinition.handler(updatePost) },
	notifications: route.get("/notifications").handler(async function* () {
		yield { message: "Ada liked your post" };
	}),
};
type Update = typeof router.posts.update;

/** The object a handler receives, with every handler argument. */
type UpdateArgs = InferServerRequest<Update>;
/** What a handler can return for the responses `.response()` defines. */
type UpdateResult = InferServerResponse<Update>;
/** What a call takes. */
type UpdateRequest = InferClientRequest<Update>;
/** Every response a call resolves with. */
type UpdateResponse = InferClientResponse<Update>;
/** Every error a call rejects with: always `Error`, plus any defined errors. */
type UpdateError = InferClientError<Update>;
/** The same errors for each route, as a tree of types. */
type PostErrors = InferClientErrors<typeof router.posts>;
/** The `data` of each event of a stream. */
type Notification = InferClientStreamData<typeof router.notifications>;
/** The type of a whole client. */
type Client = ClientFor<typeof router>;
```

## Server-Sent Events

Return an async iterable to stream events. The client iterates them.

[Server-Sent Events](https://better-rest.vercel.app/docs/server-sent-events)

```ts
import {
	createApp,
	createClient,
	route,
	sse,
	sseEvent,
} from "@better-rest/server";
import * as z from "zod";

const messages = ["Ada liked your post", "Grace commented on your post"];

const router = {
	notifications: route
		.get("/notifications")
		.response(sse(z.object({ message: z.string() }))) // optional, validates each event
		.handler(async function* () {
			for (const [i, message] of messages.entries()) {
				yield sseEvent({ message }, { id: String(i) });
			}
		}),
};

const app = createApp(router);
const client = createClient(router, {
	origin: "http://localhost",
	fetch: app.fetch,
});

const { body } = await client.notifications();
for await (const event of body) console.log(event.id, event.data.message);
```

## Interceptors

Interceptors run around every request before it's validated. Use them for
app-wide work such as logging, CORS or rate limits. Use middleware for work
that needs a route's typed input or adds context.

[Interceptor Recipes](https://better-rest.vercel.app/docs/server/interceptors#recipes)
and [Middleware or Interceptor](https://better-rest.vercel.app/docs/middleware#middleware-or-interceptor)

```ts
import { createApp, interceptor, onError, route } from "@better-rest/server";

const logging = interceptor(async ({ request, next }) => {
	const response = await next();
	console.log(request.method, request.url, response.status);
	return response;
});

const router = { hello: route.get("/hello").handler(() => "Hello") };

export default createApp(router, {
	interceptors: [logging, onError((error) => console.error(error))],
});
```

## Node

`@better-rest/server/node` serves the same routes with `node:http`. Import
interceptors from it too. They can write to the `ServerResponse`.

[Serving Routes](https://better-rest.vercel.app/docs/server/overview)

```ts
import { createServer } from "node:http";
import { route } from "@better-rest/server";
import { createApp, interceptor } from "@better-rest/server/node";

const router = { hello: route.get("/hello").handler(() => "Hello") };

const requestId = interceptor(({ response, next }) => {
	response.setHeader("x-request-id", crypto.randomUUID());
	return next();
});

createServer(createApp(router, { interceptors: [requestId] })).listen(3000);
```

## Frameworks

Serve the same routes from any framework, either all under one of its routes or
each one registered on the framework's router. The framework keeps serving
its own pages and files, and the app's interceptors and middleware don't run
for them.

[Framework Integration](https://better-rest.vercel.app/docs/server/framework-integration)

```ts
import { Hono } from "hono";
import { createCatchAllHandler, route } from "@better-rest/server";

const router = { hello: route.get("/hello").handler(() => "Hello") };
const handler = createCatchAllHandler(router);

const app = new Hono();
app.all("/api/*", async (c) => {
	const result = await handler(c.req.raw, { mountPath: "/api" });
	return result.matched ? result.response : c.notFound();
});

export default app;
```

```ts
import express from "express";
import { route } from "@better-rest/server";
import { createRouteHandlers } from "@better-rest/server/node";

const router = { hello: route.get("/hello").handler(() => "Hello") };

const app = express();
for (const { method, path, handle } of createRouteHandlers(router)) {
	const key = method.toLowerCase() as
		| "get"
		| "post"
		| "put"
		| "patch"
		| "delete";
	app[key](path, (req, res) => handle(req, res));
}
app.listen(3000);
```

## Calling Routes

A route is one definition for every caller: the browser calls it over HTTP, a
page rendered on the server calls it in the same process, and a test calls it
directly.

[Calling Routes](https://better-rest.vercel.app/docs/client/calling-routes)

### Browser Clients

A bundler macro runs `extractContract()` at build time, so the client gets the
routes' types without bundling server code. Bun runs macros itself. Vite and
other bundlers run them with `unplugin-macros`. The client sections below use
these files.

The build imports `router.ts` and what it imports, so keep them free of side
effects: create services such as a database in the server and pass them as
context. The extracted contract has no schemas, so the client can't validate
responses.

[Contract Extraction](https://better-rest.vercel.app/docs/client/contract-extraction)

```ts
// router.ts
import { route } from "@better-rest/server";
import * as z from "zod";

const posts = new Map([["1", { id: "1", title: "Hello", body: "First post" }]]);

export const router = {
	posts: {
		list: route.get("/posts").handler(() => [...posts.values()]),
		get: route
			.get("/posts/:id")
			.error("POST_NOT_FOUND", { status: 404 })
			.handler(({ params, errors }) => {
				const post = posts.get(params.id);
				if (!post) throw errors.POST_NOT_FOUND();
				return post;
			}),
		create: route
			.body(z.object({ title: z.string(), body: z.string() }))
			.handler(({ body }) => {
				const post = { id: crypto.randomUUID(), ...body };
				posts.set(post.id, post);
				return post;
			}),
	},
};
```

```ts
// contract.ts
import { extractContract } from "@better-rest/core";
import { router } from "./router.ts";

export function getContract() {
	return extractContract(router);
}
```

```ts
// client.ts
import { createClient } from "@better-rest/core";
import { getContract } from "./contract.ts" with { type: "macro" };

export const client = createClient(getContract()); // the page's origin, or pass { origin }
```

```ts
// vite.config.ts
import Macros from "unplugin-macros/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [Macros()] });
```

### Client Options

Set headers for every request, the server's mount path, and interceptors that
run around each request.

[Fetch Client](https://better-rest.vercel.app/docs/client/fetch-client#client-options)

```ts
// client.ts
import { clientInterceptor, createClient } from "@better-rest/core";
import { getContract } from "./contract.ts" with { type: "macro" };

const logging = clientInterceptor(async ({ request, next }) => {
	const response = await next();
	console.log(request.method, request.url, response.status);
	return response;
});

export const client = createClient(getContract(), {
	origin: "https://api.example.com",
	mountPath: "/api", // the same as the server's
	headers: {
		authorization: () => `Bearer ${localStorage.getItem("token")}`,
	},
	interceptors: [logging],
});
```

### TanStack Query

Get query and mutation options for each route, with typed keys. Use `fetch()`
to call a route outside a component, such as in a router loader that runs in
the browser.

[TanStack Query](https://better-rest.vercel.app/docs/client/tanstack-query)

```ts
// client.ts
import { createClient } from "@better-rest/core";
import { createTanstackQueryUtils } from "@better-rest/tanstack-query";
import { getContract } from "./contract.ts" with { type: "macro" };

export const client = createClient(getContract());
export const queryUtils = createTanstackQueryUtils(client);
```

```tsx
// posts.tsx
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryUtils } from "./client";

export function Posts() {
	const queryClient = useQueryClient();
	const posts = useQuery(
		queryUtils.posts.list.queryOptions({ select: (response) => response.body }),
	);
	const create = useMutation(
		queryUtils.posts.create.mutationOptions({
			onSuccess: () =>
				queryClient.invalidateQueries({
					queryKey: queryUtils.posts.list.key(),
				}),
		}),
	);
	return (
		<button
			onClick={() =>
				create.mutate({ body: { title: "Hello", body: "First post" } })
			}
		>
			{posts.data?.length ?? 0} posts
		</button>
	);
}
```

```ts
// loaders.ts
import { queryUtils } from "./client";

export async function loadPost(id: string) {
	const { body: post } = await queryUtils.posts.get.fetch({ params: { id } });
	return post;
}
```

### Local Calls

`call()` runs one route with its validation and middleware, without HTTP, such
as in server code that uses what the browser calls over the API. Here a server
component calls it.

[Local Calls](https://better-rest.vercel.app/docs/client/local-calls)

```tsx
// post.tsx
import { call } from "@better-rest/server";
import { router } from "./router.ts";

export async function Post({ id }: { id: string }) {
	const { body: post } = await call(router.posts.get, { params: { id } });
	return <h1>{post.title}</h1>;
}
```

## Testing

Test one route with `call()`, or the whole app, including interceptors and
encoding, with a client whose `fetch` is the app's.

[Testing](https://better-rest.vercel.app/docs/testing)

```ts
// posts.test.ts
import { createClient } from "@better-rest/core";
import { call, createApp } from "@better-rest/server";
import { expect, it } from "vitest";
import { router } from "./router.ts";

it("returns a post", async () => {
	const { body } = await call(router.posts.get, { params: { id: "1" } });
	expect(body.title).toBe("Hello");
});

it("rejects a missing post", async () => {
	await expect(
		call(router.posts.get, { params: { id: "2" } }),
	).rejects.toMatchObject({ code: "POST_NOT_FOUND" });
});

const client = createClient(router, {
	origin: "http://localhost",
	fetch: createApp(router).fetch,
});

it("serves a post", async () => {
	const { body } = await client.posts.get({ params: { id: "1" } });
	expect(body.title).toBe("Hello");
});
```

## Contract-first

Define routes in a contract with `@better-rest/core`, and implement them on the
server. The client imports the contract directly.

[Contract-first](https://better-rest.vercel.app/docs/contract-first)

```ts
// contract.ts
import { route } from "@better-rest/core";
import * as z from "zod";

export const contract = {
	posts: {
		get: route
			.get("/posts/:id")
			.response(
				z.object({ id: z.string(), title: z.string(), body: z.string() }),
			)
			.error("POST_NOT_FOUND", { status: 404 }),
	},
};
```

```ts
// server.ts
import { createApp, implement } from "@better-rest/server";
import { contract } from "./contract.ts";

const router = {
	posts: {
		get: implement(contract.posts.get).handler(({ params }) => ({
			id: params.id,
			title: "Hello",
			body: "First post",
		})),
	},
};

export default createApp(router);
```

```ts
// client.ts
import { createClient } from "@better-rest/core";
import { contract } from "./contract";

export const client = createClient(contract);
```

## OpenAPI

Generate an OpenAPI document from the routes.

[OpenAPI](https://better-rest.vercel.app/docs/openapi)

```ts
import { createOpenApiDocument, route } from "@better-rest/server";
import * as z from "zod";

const router = {
	posts: {
		list: route
			.get("/posts")
			.response(
				z.array(
					z.object({ id: z.string(), title: z.string(), body: z.string() }),
				),
			)
			.openAPI({ summary: "List posts", tags: ["Posts"] })
			.handler(() => [{ id: "1", title: "Hello", body: "First post" }]),
	},
};

const document = createOpenApiDocument(router, {
	info: { title: "Blog API", version: "1.0.0" },
});
```

## MCP Tools

`createToolsFromRoutes()` turns routes into tools for an MCP server or an agent
SDK. Each call runs the route with its validation and middleware, and returns
JSON, text, images or files by the body's content type. Pass the MCP request's
credentials as `context`, and routes authorize tool calls the same way they
authorize HTTP requests.

[Tools](https://better-rest.vercel.app/docs/agents/tools) and
[MCP](https://better-rest.vercel.app/docs/agents/mcp)

```ts
import {
	createMcpHandler,
	fromJsonSchema,
	McpServer,
} from "@modelcontextprotocol/server";
import { createApp, createToolsFromRoutes, route } from "@better-rest/server";
import * as z from "zod";

const posts = [{ id: "1", title: "Hello", body: "First post" }];

const router = {
	posts: {
		search: route
			.get("/posts/search")
			.query(z.object({ text: z.string().describe("Words to find in posts") }))
			.openAPI({ summary: "Search posts by their title and body" })
			.handler(({ query }) =>
				posts.filter(({ title, body }) =>
					`${title} ${body}`.includes(query.text),
				),
			),
	},
};

const tools = createToolsFromRoutes(router);

const mcp = createMcpHandler(() => {
	const server = new McpServer({ name: "blog", version: "1.0.0" });
	for (const { definition, call } of tools) {
		const { name, inputSchema, outputSchema, ...config } = definition;
		server.registerTool(
			name,
			{
				...config,
				inputSchema: fromJsonSchema<Record<string, unknown>>(inputSchema),
				...(outputSchema && { outputSchema: fromJsonSchema(outputSchema) }),
			},
			(args) => call(args),
		);
	}
	return server;
});

const app = createApp(router);

Bun.serve({
	...app,
	routes: { ...app.routes, "/mcp": (request) => mcp.fetch(request) },
});
```
