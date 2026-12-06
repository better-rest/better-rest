# rest-rpc

Type-safe REST APIs, for developers and agents. Write a route once, and it's a
validated HTTP endpoint, a typed client call, TanStack Query options, an
OpenAPI operation and a tool for MCP servers and agent SDKs. Below are the common patterns, each a complete example. See the
[documentation](https://rest-rpc.vercel.app/docs/quickstart) for the rest, or
[llms.txt](https://rest-rpc.vercel.app/llms.txt) for agents.

- [`@rest-rpc/server`](https://npmx.dev/package/@rest-rpc/server): routes and
  serving. Server code, tests included, imports only this package.
- [`@rest-rpc/core`](https://npmx.dev/package/@rest-rpc/core): the client,
  contracts and OpenAPI. Client code imports this package.
- [`@rest-rpc/tanstack-query`](https://npmx.dev/package/@rest-rpc/tanstack-query):
  TanStack Query options and keys.

## Contents

- [Hello World](#hello-world)
- [Methods and Paths](#methods-and-paths)
- [Request Validation](#request-validation)
- [Status, Headers and Cookies](#status-headers-and-cookies)
- [Defined Responses](#defined-responses)
- [Errors](#errors)
- [Shared Errors](#shared-errors)
- [Middleware, Context and Metadata](#middleware-context-and-metadata)
- [Type Helpers](#type-helpers)
- [Server-Sent Events](#server-sent-events)
- [Content Types](#content-types)
- [Codecs](#codecs)
- [Raw and Static Responses](#raw-and-static-responses)
- [Interceptors](#interceptors)
- [Node](#node)
- [Frameworks](#frameworks)
- [Browser Clients](#browser-clients)
- [Client Options](#client-options)
- [TanStack Query](#tanstack-query)
- [Contract-first](#contract-first)
- [Local Calls](#local-calls)
- [OpenAPI](#openapi)
- [MCP Tools](#mcp-tools)

## Hello World

A route, an app and a typed client. The client here calls the app in the same
process, which is also how to test it.

See [Quickstart](https://rest-rpc.vercel.app/docs/quickstart)

```ts
import { createApp, createClient, route } from "@rest-rpc/server";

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

A route without a method is a `POST`, and without a path it's at its keys in
the route tree. `:name` segments are string params.

See [Route Builder](https://rest-rpc.vercel.app/docs/route-builder#method-and-path)

```ts
import { route } from "@rest-rpc/server";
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
`context`, the `route` with its metadata, the defined `errors`, `respond()` for
statuses, headers and cookies, and a `signal` that aborts when the client
disconnects. The native `Request` isn't passed; put it in the context when a
route needs it.

See [Validation](https://rest-rpc.vercel.app/docs/http-behavior/validation) and
[Handler Arguments](https://rest-rpc.vercel.app/docs/route-builder#handler-arguments)

```ts
import { route } from "@rest-rpc/server";
import * as z from "zod";

const search = route
	.get("/users/:id/posts")
	.params(z.object({ id: z.coerce.number() }))
	.query(
		z.object({
			sort: z.enum(["new", "top"]).optional(),
			tags: z.array(z.string()).optional(),
		}),
	)
	.headers(z.object({ "x-request-id": z.string() }))
	.handler(({ params, query, headers }) => ({
		userId: params.id, // number
		sort: query.sort ?? "new",
		tags: query.tags ?? [], // sent as tags[]=a&tags[]=b
		requestId: headers["x-request-id"],
	}));
```

## Status, Headers and Cookies

Return the body, or `respond()` to also set the status, headers or cookies.

See [Responses](https://rest-rpc.vercel.app/docs/route-builder#responses)

```ts
import { createApp, createClient, route } from "@rest-rpc/server";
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

Without `.response()`, responses are inferred from the handler and not
validated. Define them to validate them and document them in OpenAPI.

See [Defined Responses](https://rest-rpc.vercel.app/docs/route-builder#defined-responses)

```ts
import { route } from "@rest-rpc/server";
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

## Errors

Errors are thrown. An error the route defines is typed on the client, with its
code and `data`.

See [Errors](https://rest-rpc.vercel.app/docs/errors)

```ts
import {
	createApp,
	createClient,
	isDefinedError,
	route,
	safe,
} from "@rest-rpc/server";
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
if (isDefinedError(error)) console.log(error.code, error.data.id); // "POST_NOT_FOUND" "2"
else if (error) throw error;
else console.log(data.body.title);
```

## Shared Errors

`routeError()` defines an error once, to throw from any code and add to routes.

See [Errors Outside Handlers](https://rest-rpc.vercel.app/docs/errors#outside-handlers)

```ts
import { route, routeError } from "@rest-rpc/server";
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

Middleware runs around the handler and passes it values through `context`. It
receives the same arguments as the handler, plus `next`, typed by what the
route declares before it. The server provides initial context, and metadata
tells shared middleware about each route.

See [Middleware and Context](https://rest-rpc.vercel.app/docs/middleware)

```ts
import { createApp, route } from "@rest-rpc/server";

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

Types inferred from a route, to write a handler or a service apart from it, or
to type client code. Each also takes a route tree, and returns a tree of types.

See [Type Helpers](https://rest-rpc.vercel.app/docs/route-builder#type-helpers)
and [Client Type Helpers](https://rest-rpc.vercel.app/docs/client/fetch-client#type-helpers)

```ts
import type {
	ClientFor,
	InferClientError,
	InferClientRequest,
	InferClientResponse,
	InferClientStreamData,
} from "@rest-rpc/core";
import {
	route,
	type InferServerHandler,
	type InferServerRequest,
	type InferServerResponse,
} from "@rest-rpc/server";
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
/** The route's defined errors. */
type UpdateError = InferClientError<Update>;
/** The `data` of each event of a stream. */
type Notification = InferClientStreamData<typeof router.notifications>;
/** The type of a whole client. */
type Client = ClientFor<typeof router>;
```

## Server-Sent Events

Return an async iterable to stream events. The client iterates them.

See [Server-Sent Events](https://rest-rpc.vercel.app/docs/server-sent-events)

```ts
import {
	createApp,
	createClient,
	route,
	sse,
	sseEvent,
} from "@rest-rpc/server";
import * as z from "zod";

const messages = ["Ada liked your post", "Grace commented on your post"];

const router = {
	notifications: route
		.get("/notifications")
		.response(sse(z.object({ message: z.string() }))) // optional, validates each event
		.handler(async function* ({ signal }) {
			for (const [i, message] of messages.entries()) {
				if (signal.aborted) break;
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

## Content Types

A body is JSON unless its `content-type` header says otherwise. `FormData` is
always sent as `multipart/form-data`, and a binary body arrives as a `Blob`.

See [Content Types and Codecs](https://rest-rpc.vercel.app/docs/http-behavior/encoding#bodies)

```ts
import { createApp, createClient, route } from "@rest-rpc/server";
import * as z from "zod";

const router = {
	upload: route
		.post("/upload")
		.body(z.instanceof(FormData))
		.handler(({ body, respond }) =>
			respond(`Got ${body.getAll("file").length} file(s)`, {
				headers: { "content-type": "text/plain" },
			}),
		),
};

const app = createApp(router);
const client = createClient(router, {
	origin: "http://localhost",
	fetch: app.fetch,
});

const form = new FormData();
form.set("file", new Blob(["Hello"]), "hello.txt");
const { body } = await client.upload({ body: form });
console.log(body); // "Got 1 file(s)"
```

## Codecs

A codec sends another format, such as superjson to keep `Date` values. Pass
the same codecs to the client and the server.

See [Custom Codecs](https://rest-rpc.vercel.app/docs/http-behavior/encoding#custom-codecs)

```ts
import { bodyCodec, createApp, createClient, route } from "@rest-rpc/server";
import superjson from "superjson";

const superjsonCodec = bodyCodec("application/vnd.superjson+json", {
	serialize: (value) => superjson.stringify(value),
	deserialize: async (body) => superjson.parse(await body.text()),
});

const router = {
	post: route
		.get("/post")
		.handler(({ respond }) =>
			respond(
				{ title: "Hello", publishedAt: new Date() },
				{ headers: { "content-type": "application/vnd.superjson+json" } },
			),
		),
};

const bodyCodecs = [superjsonCodec];
const app = createApp(router, { bodyCodecs });
const client = createClient(router, {
	origin: "http://localhost",
	fetch: app.fetch,
	bodyCodecs,
});

const { body } = await client.post();
console.log(body.publishedAt instanceof Date); // true
```

## Raw and Static Responses

A route answers with a typed body, or with `respond()` for other statuses,
headers and content types. Return a Fetch `Response` for what the builder
can't describe, such as a redirect, and declare it with `raw()` to describe it
in OpenAPI. A response that never changes is `.static()`, built once at
startup.

See [Raw Responses](https://rest-rpc.vercel.app/docs/route-builder#raw-responses)

```ts
import { raw, route } from "@rest-rpc/server";

const download = route
	.get("/images/:id")
	.response(raw({ description: "Redirects to the image on the CDN" }))
	.handler(({ params }) =>
		Response.redirect(`https://cdn.example.com/${params.id}`, 302),
	);

const health = route.get("/health").static({ ok: true });
```

## Interceptors

Interceptors run around every request before it's validated, for app-wide
work such as logging, CORS or rate limits. Work that needs a route's
typed input or adds context is middleware.

See [Interceptor Recipes](https://rest-rpc.vercel.app/docs/server/interceptors#recipes)
and [Middleware or Interceptor](https://rest-rpc.vercel.app/docs/middleware#middleware-or-interceptor)

```ts
import { createApp, interceptor, onError, route } from "@rest-rpc/server";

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

`@rest-rpc/server/node` serves the same routes with `node:http`. Its
interceptors come from there too, and write to the `ServerResponse`.

See [Serving Routes](https://rest-rpc.vercel.app/docs/server/overview)

```ts
import { createServer } from "node:http";
import { route } from "@rest-rpc/server";
import { createApp, interceptor } from "@rest-rpc/server/node";

const router = { hello: route.get("/hello").handler(() => "Hello") };

const requestId = interceptor(({ response, next }) => {
	response.setHeader("x-request-id", crypto.randomUUID());
	return next();
});

createServer(createApp(router, { interceptors: [requestId] })).listen(3000);
```

## Frameworks

Serve the same routes from any framework: under one of its routes, or each
registered on its router. Pages, files and other libraries' handlers are
served next to them by the framework or the runtime, without the app's
interceptors and middleware.

See [Framework Integration](https://rest-rpc.vercel.app/docs/server/framework-integration)

```ts
import { Hono } from "hono";
import { createCatchAllHandler, route } from "@rest-rpc/server";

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
import { route } from "@rest-rpc/server";
import { createRouteHandlers } from "@rest-rpc/server/node";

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

## Browser Clients

A bundler macro runs `extractContract()` at build time, so the client gets the
routes' types without any server code. Bun runs macros itself, and Vite and
other bundlers with `unplugin-macros`. The client sections below use these
files.

The build imports `router.ts` and what it imports, so keep them free of side
effects: create services such as a database in the server and pass them as
context. The extracted contract has no schemas, so the client can't validate
responses.

See [Contract Extraction](https://rest-rpc.vercel.app/docs/client/contract-extraction)

```ts
// router.ts
import { route } from "@rest-rpc/server";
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
import { extractContract } from "@rest-rpc/core";
import { router } from "./router.ts";

export function getContract() {
	return extractContract(router);
}
```

```ts
// client.ts
import { createClient } from "@rest-rpc/core";
import { getContract } from "./contract.ts" with { type: "macro" };

export const client = createClient(getContract()); // the page's origin, or pass { origin }
```

```ts
// vite.config.ts
import Macros from "unplugin-macros/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [Macros()] });
```

## Client Options

Headers for every request, the server's mount path, and interceptors around
each request.

See [Fetch Client](https://rest-rpc.vercel.app/docs/client/fetch-client#client-options)

```ts
// client.ts
import { clientInterceptor, createClient } from "@rest-rpc/core";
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

## TanStack Query

Query and mutation options for each route, with typed keys. `fetch()` calls a
route directly, such as in a router loader.

See [TanStack Query](https://rest-rpc.vercel.app/docs/client/tanstack-query)

```ts
// client.ts
import { createClient } from "@rest-rpc/core";
import { createTanstackQueryUtils } from "@rest-rpc/tanstack-query";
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

## Contract-first

Define routes in a contract with `@rest-rpc/core`, and implement them on the
server. The client imports the contract directly.

See [Contract-first](https://rest-rpc.vercel.app/docs/contract-first)

```ts
// contract.ts
import { route } from "@rest-rpc/core";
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
import { createApp, implement } from "@rest-rpc/server";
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
import { createClient } from "@rest-rpc/core";
import { contract } from "./contract";

export const client = createClient(contract, { validateResponses: true });
```

## Local Calls

`call()` runs one route with its validation and middleware, without HTTP. To
test the whole app, pass `app.fetch` to the client as in
[Hello World](#hello-world).

See [Local Calls](https://rest-rpc.vercel.app/docs/client/local-calls)

```ts
import { call, route } from "@rest-rpc/server";
import * as z from "zod";

const double = route
	.get("/double/:n")
	.params(z.object({ n: z.coerce.number() }))
	.handler(({ params }) => params.n * 2);

const { body } = await call(double, { params: { n: 21 } });
console.log(body); // 42
```

## OpenAPI

Generate an OpenAPI document from the routes.

See [OpenAPI](https://rest-rpc.vercel.app/docs/tooling/openapi)

```ts
import { createOpenApiDocument, route } from "@rest-rpc/server";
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
SDK. Each call runs the route with its validation and middleware, so routes
are authorized as over HTTP when the MCP request's credentials are passed as
`context`.

See [MCP Tools](https://rest-rpc.vercel.app/docs/tooling/mcp-tools)

```ts
import {
	createMcpHandler,
	fromJsonSchema,
	McpServer,
} from "@modelcontextprotocol/server";
import { createApp, createToolsFromRoutes, route } from "@rest-rpc/server";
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
			(args, { mcpReq }) => call(args, { signal: mcpReq.signal }),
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
