import {
	noBody,
	raw,
	route as contractRoute,
	routeError,
	sse,
	type,
	type InferClientError,
	type InferClientResponse,
	type InferClientStreamData,
	type RouteError,
} from "@better-rest/core";
import type { HttpRequest } from "./httpRequest.ts";
import { respond } from "../pipeline/respond.ts";
import { sseEvent } from "../pipeline/sse.ts";
import type { DefaultContext, ExtendContext } from "./context.ts";
import { implement } from "./implement.ts";
import { route } from "./routeBuilder.ts";
import type {
	InferServerHandler,
	InferServerRequest,
	InferServerResponse,
	RouteRequest,
} from "./routeBuilder.types.ts";

type Values = { requestId: string };
const fieldRoute = route.$context<Values>();

describe("routeBuilder types", () => {
	it("checks defined response statuses and bodies", () => {
		const defined = route.get("/").response(type<{ id: string }>());
		defined.handler(() => respond({ id: "ok" }));
		// @ts-expect-error The route only defines status 200.
		defined.handler(() => respond({ id: "missing" }, { status: 404 }));
		// @ts-expect-error The defined body requires a string id.
		defined.handler(() => respond({ id: 1 }));
	});

	it("types the context as a readonly object of the declared values", () => {
		route.$context<{ count: number }>().handler(({ context }) => {
			expectTypeOf(context.count).toEqualTypeOf<number>();
			// @ts-expect-error The context is readonly.
			context.count = 1;
			// @ts-expect-error Context keys must be declared or injected.
			void context.missing;
			return "ok";
		});
	});

	it("passes handler fields and context through middleware to the handler", () => {
		const middleware = fieldRoute.defineMiddleware(({ context, next }) => {
			expectTypeOf(context.requestId).toEqualTypeOf<string>();
			return next();
		});
		fieldRoute
			.use(middleware)
			.get("/")
			.params(type<{ id: string }>())
			.use(({ params, next }) => {
				expectTypeOf(params).toEqualTypeOf<{ id: string }>();
				return next({ context: { itemId: params.id } });
			})
			.handler(({ context }) => {
				expectTypeOf(context.itemId).toEqualTypeOf<string>();
				return context.requestId;
			});
	});

	it("infers the context selected for a server route", () => {
		const defined = fieldRoute.get("/").params(type<{ id: string }>());
		type Request = InferServerRequest<typeof defined>;
		expectTypeOf<Request["context"]>().toEqualTypeOf<
			Readonly<ExtendContext<DefaultContext, Values>>
		>();
		expectTypeOf<Request["params"]>().toEqualTypeOf<{ id: string }>();
		expectTypeOf<Request["route"]>().not.toHaveProperty("context");
		expectTypeOf<Request["route"]["method"]>().toEqualTypeOf<"GET">();
		const completed = fieldRoute.handler(() => "ok");
		expectTypeOf<
			InferServerRequest<typeof completed>["context"]
		>().toEqualTypeOf<Readonly<ExtendContext<DefaultContext, Values>>>();
		const contractDefined = contractRoute.get("/");
		expectTypeOf<
			InferServerRequest<typeof contractDefined>["context"]
		>().toEqualTypeOf<Readonly<DefaultContext>>();
	});

	it("infers handler requests and responses from the handler signature", () => {
		const defined = contractRoute
			.get("/:id")
			.params(type<{ id: string }>())
			.response(type<string>());
		type Route = (typeof defined)["~betterrest"];
		expectTypeOf<InferServerRequest<typeof defined>>().toEqualTypeOf<
			RouteRequest<Route, DefaultContext>
		>();
		type Response = InferServerResponse<typeof defined>;
		expectTypeOf("ok").toExtend<Response>();
		expectTypeOf(respond("ok")).toExtend<Response>();
		expectTypeOf({ status: 200 as const, body: "ok" }).not.toExtend<Response>();
		const tree = { users: { get: defined } };
		expectTypeOf<
			InferServerRequest<typeof tree>["users"]["get"]
		>().toEqualTypeOf<Parameters<InferServerHandler<typeof defined>>[0]>();
		expectTypeOf<
			InferServerResponse<typeof tree>["users"]["get"]
		>().toEqualTypeOf<InferServerResponse<typeof defined>>();
	});

	it("returns the inputs of response schemas", () => {
		const toNumber = (input: string) => Number(input);
		const defined = route.get("/").response(type(toNumber), {
			headers: type((input: { count: number }) => ({
				count: String(input.count),
			})),
		});
		defined.handler(() => respond("1", { headers: { count: 1 } }));
		// @ts-expect-error The body is the schema's output.
		defined.handler(() => respond(1, { headers: { count: 1 } }));
		// @ts-expect-error The header is the schema's output.
		defined.handler(() => respond("1", { headers: { count: "1" } }));
		const events = route.get("/").response(sse(type(toNumber)));
		events.handler(async function* () {
			yield "1";
		});
		// @ts-expect-error The event is the schema's output.
		events.handler(async function* () {
			yield 1;
		});
	});

	it("returns respond() results or the body of a single defined response", () => {
		const created = route.post("/").response(type<string>(), { status: 201 });
		created.handler(() => "ok");
		created.handler(() => respond("ok", { status: 201 }));
		// @ts-expect-error The route only defines status 201.
		created.handler(() => respond("ok", { status: 200 }));
		// @ts-expect-error The defined body is a string.
		created.handler(() => respond(1));
		const empty = route.delete("/").response(noBody());
		empty.handler(() => {});
	});

	it("returns the 200 body directly when multiple responses are defined", () => {
		const defined = route
			.get("/")
			.response(type<string>())
			.response(type<{ id: string }>(), { status: 201 });
		defined.handler(() => "ok");
		defined.handler(() => respond("ok"));
		defined.handler(() => respond({ id: "new" }, { status: 201 }));
		// @ts-expect-error A plain body is the 200 body.
		defined.handler(() => ({ id: "new" }));
		// @ts-expect-error Only status 200 is the default among several.
		defined.handler(() => respond({ id: "new" }));
	});

	it("requires envelopes when multiple responses without 200 are defined", () => {
		const defined = route
			.post("/")
			.response(type<{ id: string }>(), { status: 201 })
			.response(type<{ queued: boolean }>(), { status: 202 });
		defined.handler(() => respond({ id: "new" }, { status: 201 }));
		// @ts-expect-error Plain bodies are ambiguous between defined statuses.
		defined.handler(() => ({ id: "new" }));
	});
});

describe("route errors", () => {
	const Unauthorized = routeError("UNAUTHORIZED", { status: 401 });
	const NotFound = routeError("NOT_FOUND", {
		status: 404,
		data: type<{ id: string }>(),
	});

	it("types defined error factories on middleware and the handler and keeps responses inferred", () => {
		const value = route
			.error(Unauthorized)
			.get("/users/:id")
			.use(({ errors, next }) => {
				errors.UNAUTHORIZED();
				return next();
			})
			.error(NotFound)
			.handler(({ errors, params }) => {
				expectTypeOf(errors.NOT_FOUND).returns.toEqualTypeOf<
					RouteError<"NOT_FOUND", { id: string }, 404, Record<string, unknown>>
				>();
				// @ts-expect-error The data input is required.
				errors.NOT_FOUND();
				if (!params.id) throw errors.NOT_FOUND({ data: { id: params.id } });
				return { id: params.id };
			});
		expectTypeOf<
			InferClientResponse<typeof value>["status"]
		>().toEqualTypeOf<200>();
		route.handler(({ errors }) => {
			expectTypeOf(errors).toEqualTypeOf<{}>();
			return "ok";
		});
	});

	it("types defined guards and middleware by their builder, and requires what they read", () => {
		type Db = { findUser(token: string | null): { id: string } | undefined };
		const base = route.$context<{ db: Db }>().error(Unauthorized);
		const requireUser = base.defineGuard(
			async ({ request, context, errors }) => {
				const user = context.db.findUser(request.headers.get("authorization"));
				if (!user) throw errors.UNAUTHORIZED();
				return { context: { user } };
			},
		);
		const trace = route
			.headers(type<{ "x-trace": string }>())
			.defineMiddleware(({ headers, next }) =>
				next({ context: { trace: headers["x-trace"] } }),
			);
		base
			.guard(requireUser)
			.post("/posts/:id")
			.error("OTHER", { status: 409 })
			.headers(type<{ "x-trace": string; "x-more": string }>())
			.body(type<{ title: string }>())
			.response(type<string>(), { status: 201 })
			.use(trace)
			.handler(({ context }) => {
				expectTypeOf(context.user).toEqualTypeOf<{ id: string }>();
				expectTypeOf(context.trace).toEqualTypeOf<string>();
				return context.trace;
			});
		const contract = {
			get: contractRoute
				.get("/posts/:id")
				.error(Unauthorized)
				.response(type<string>()),
		};
		implement(contract)
			.$context<{ db: Db }>()
			.routes.get.guard(requireUser)
			.handler(({ context }) => context.user.id);

		// @ts-expect-error The route has no `db` in its context.
		route.error(Unauthorized).guard(requireUser);
		// @ts-expect-error The route types `db` differently.
		route.$context<{ db: string }>().error(Unauthorized).guard(requireUser);
		// @ts-expect-error The route doesn't define UNAUTHORIZED.
		route.$context<{ db: Db }>().guard(requireUser);
		// @ts-expect-error The route doesn't define the header.
		route.use(trace);
		// @ts-expect-error A guard can't read input.
		route.headers(type<{ "x-trace": string }>()).guard(trace);
	});

	it("adds guards and middleware defined on the plain builder, or as functions, to any route or contract", () => {
		const requireUser = async ({ request }: { request: HttpRequest }) => {
			const user = request.headers.get("authorization");
			if (!user) throw new Unauthorized();
			return { context: { user } };
		};
		const readAddress = route.defineGuard(({ request }) => ({
			context: { address: request.headers.get("x-forwarded-for") },
		}));
		const timing = route.defineMiddleware(async ({ route, next }) => {
			const response = await next({ context: { path: route.path } });
			return response;
		});
		const contract = {
			posts: { get: contractRoute.get("/posts/:id").response(type<string>()) },
		};
		const implemented = implement(contract)
			.guard(readAddress)
			.guard(requireUser)
			.use(timing);
		implemented.routes.posts.get.handler(({ context }) => {
			expectTypeOf(context.address).toEqualTypeOf<string | null>();
			expectTypeOf(context.user).toEqualTypeOf<string>();
			return String(context.path);
		});
		route
			.get("/posts")
			.query(type<{ page: string }>())
			.guard(readAddress)
			.guard(requireUser)
			.use(timing)
			.handler(({ context }) => context.user);
	});

	it("intersects context declared at any builder stage", () => {
		route
			.headers(type<{ authorization: string }>())
			.$context<{ user: string }>()
			.use(({ next }) => next())
			.$context<{ tenant: string }>()
			.get("/")
			.$context<{ user: "admin" }>()
			.handler(({ context }) => {
				expectTypeOf(context.user).toEqualTypeOf<"admin">();
				expectTypeOf(context.tenant).toEqualTypeOf<string>();
				return "ok";
			});
	});
});

describe("implicit response inference", () => {
	it("rejects respond() header names with uppercase letters", () => {
		const headers: Record<string, string> = {};
		respond("ok", { headers: { "x-total": 1 } });
		respond("ok", { headers });
		// @ts-expect-error Received header names are lowercase.
		respond("ok", { headers: { "X-Total": 1 } });
		route.get("/").handler(({ respond }) =>
			// @ts-expect-error Received header names are lowercase.
			respond("ok", { headers: { "X-Total": 1 } }),
		);
	});

	it("preserves sync and async status unions", () => {
		const sync = route
			.get("/")
			.handler(() =>
				Math.random() > 0.5
					? respond({ id: "new" }, { status: 201 })
					: respond({ queued: true }, { status: 202 }),
			);
		const asyncRoute = route
			.get("/")
			.handler(async () =>
				Math.random() > 0.5
					? respond({ id: "new" }, { status: 201 })
					: respond({ queued: true }, { status: 202 }),
			);
		expectTypeOf<InferClientResponse<typeof sync>>().toEqualTypeOf<
			InferClientResponse<typeof asyncRoute>
		>();
		expectTypeOf<InferClientResponse<typeof sync>["status"]>().toEqualTypeOf<
			201 | 202
		>();
	});

	it("leaves returned error statuses out of the client's response", () => {
		const get = route
			.get("/")
			.handler(() =>
				Math.random() > 0.5 ? "ok" : respond("missing", { status: 404 }),
			);
		expectTypeOf<
			InferClientResponse<typeof get>["status"]
		>().toEqualTypeOf<200>();
		expectTypeOf<
			InferClientResponse<typeof get>["body"]
		>().toEqualTypeOf<"ok">();
	});

	it("rejects inferred statuses outside 200 to 599", () => {
		// @ts-expect-error The status can't be sent as a response.
		route.handler(() => respond(undefined, { status: 600 }));
	});

	it("rejects a body on an inferred 204", () => {
		// @ts-expect-error A 204 response has no body.
		route.handler(() => respond({ id: "1" }, { status: 204 }));
	});

	it("infers empty bodies and response headers", () => {
		const empty = route
			.get("/")
			.handler(() => respond(undefined, { status: 204 }));
		expectTypeOf<
			InferClientResponse<typeof empty>["body"]
		>().toEqualTypeOf<undefined>();
		const nothing = route.handler(() => {});
		expectTypeOf<InferClientResponse<typeof nothing>>().toEqualTypeOf<{
			status: 200;
			body: undefined;
			headers: Record<string, string>;
			cookies: readonly string[];
		}>();
		const custom = route.get("/").handler(() =>
			respond("ok", {
				headers: { count: 2, enabled: true, omitted: undefined },
			}),
		);
		expectTypeOf<InferClientResponse<typeof custom>["headers"]>().toEqualTypeOf<
			Record<string, string> & {
				count: string;
				enabled: string;
				omitted: undefined;
			}
		>();
	});

	it("keeps the status of responses with the same body", () => {
		const create = route
			.post("/")
			.handler(() =>
				Math.random() > 0.5 ? respond("ok", { status: 201 }) : respond("ok"),
			);
		expectTypeOf<InferClientResponse<typeof create>["status"]>().toEqualTypeOf<
			200 | 201
		>();
	});

	it("types a header that only some responses send as possibly undefined", () => {
		const get = route
			.get("/")
			.handler(() =>
				Math.random() > 0.5
					? respond("ok", { headers: { etag: "1" } })
					: respond("ok"),
			);
		expectTypeOf<
			InferClientResponse<typeof get>["headers"]["etag"]
		>().toEqualTypeOf<"1" | undefined>();
	});

	it("infers bodies that may be undefined", () => {
		const plain = route.handler(() => (Math.random() > 0.5 ? 1 : undefined));
		const responded = route.handler(() =>
			Math.random() > 0.5 ? respond(1) : respond(undefined),
		);
		type Plain = InferClientResponse<typeof plain>["body"];
		type Responded = InferClientResponse<typeof responded>["body"];
		expectTypeOf<Plain>().toEqualTypeOf<1 | undefined>();
		expectTypeOf<Responded>().toEqualTypeOf<1 | undefined>();
		const nothing = route.response(type<void>()).handler(() => {});
		type Nothing = InferClientResponse<typeof nothing>["body"];
		expectTypeOf<Nothing>().toEqualTypeOf<undefined>();
		const events = async function* () {
			yield 1;
		};
		const stream = route.handler(() =>
			Math.random() > 0.5 ? events() : undefined,
		);
		expectTypeOf<
			InferClientStreamData<typeof stream>
		>().toEqualTypeOf<number>();
	});

	it("infers content types from content-type headers as they are written", () => {
		const csv = route.get("/").handler(() =>
			respond("a", {
				headers: { "content-type": "text/csv; charset=utf-8" },
			}),
		);
		expectTypeOf<
			InferClientResponse<typeof csv>["headers"]["content-type"]
		>().toEqualTypeOf<"text/csv; charset=utf-8">();
		const events = route.get("/").handler(() =>
			respond(
				(async function* () {
					yield 1;
				})(),
				{ headers: { "content-type": "text/event-stream; charset=utf-8" } },
			),
		);
		expectTypeOf<InferClientResponse<typeof events>["body"]>().toEqualTypeOf<
			AsyncIterable<{
				data: number;
				id?: string;
				event?: string;
				retry?: number;
			}>
		>();
	});

	it("types binary bodies as the Blob the client reads", () => {
		const stream = route
			.get("/")
			.handler(() => new ReadableStream<Uint8Array>());
		expectTypeOf<
			InferClientResponse<typeof stream>["body"]
		>().toEqualTypeOf<Blob>();
		const bytes = route.get("/").handler(() => new Uint8Array());
		expectTypeOf<
			InferClientResponse<typeof bytes>["body"]
		>().toEqualTypeOf<Blob>();
	});

	it("types bodies by a literal content type, as the client reads them", () => {
		const csv = route.get("/").handler(() =>
			respond(new ReadableStream<Uint8Array>(), {
				headers: { "content-type": "text/csv; charset=utf-8" },
			}),
		);
		expectTypeOf<
			InferClientResponse<typeof csv>["body"]
		>().toEqualTypeOf<string>();
		const xml = route.get("/").handler(() =>
			respond("<posts />", {
				headers: { "content-type": "application/xml" },
			}),
		);
		expectTypeOf<
			InferClientResponse<typeof xml>["body"]
		>().toEqualTypeOf<Blob>();
		const json = route.get("/").handler(() =>
			respond(new Blob(), {
				headers: { "content-type": "application/json" },
			}),
		);
		expectTypeOf<
			InferClientResponse<typeof json>["body"]
		>().toEqualTypeOf<unknown>();
		const defined = route.get("/").response(type<Uint8Array>(), {
			headers: type<{ "content-type": "text/plain" }>(),
		});
		expectTypeOf<
			InferClientResponse<typeof defined>["body"]
		>().toEqualTypeOf<string>();
	});

	it("accepts handlers that only throw", () => {
		const stub = route.get("/").handler(() => {
			throw new Error("Not implemented");
		});
		expectTypeOf<InferClientResponse<typeof stub>>().toBeNever();
	});

	it("types routes that may return a Response loosely, keeping defined errors", () => {
		const NotFound = routeError("NOT_FOUND", { status: 404 });
		const raw = route
			.get("/")
			.error(NotFound)
			.handler(() =>
				Math.random() > 0.5 ? new Response("raw") : { id: "one" },
			);
		expectTypeOf<InferClientResponse<typeof raw>>().toEqualTypeOf<{
			status: number;
			body: unknown;
			headers: Record<string, string>;
			cookies: readonly string[];
		}>();
		expectTypeOf<InferClientError<typeof raw>>().toEqualTypeOf<
			RouteError<"NOT_FOUND", undefined, 404, Record<string, string>> | Error
		>();
	});

	it("requires routes defined with raw() to return a Response", () => {
		const declared = route.get("/").response(raw());
		declared.handler(() => new Response("raw"));
		// @ts-expect-error The handler must return a Response.
		declared.handler(() => ({ id: "one" }));
	});

	it("rejects a Response passed to respond()", () => {
		route.get("/").handler(({ respond }) =>
			// @ts-expect-error Return a Response directly. respond() options don't apply to it.
			respond(new Response("raw")),
		);
		// @ts-expect-error Any Response in the body type is rejected.
		respond(Math.random() > 0.5 ? new Response("raw") : "text");
	});

	it("infers a handler that returns a stream or another body", () => {
		const optional = route.handler(({ request }) =>
			request.url
				? (async function* () {
						yield 1;
					})()
				: "none",
		);
		expectTypeOf<InferClientResponse<typeof optional>["body"]>().toEqualTypeOf<
			| "none"
			| AsyncIterable<{
					data: number;
					id?: string;
					event?: string;
					retry?: number;
			  }>
		>();
	});

	it("infers stream and SSE data independently of metadata", () => {
		async function* chunks() {
			yield sseEvent({ count: 1 }, { id: "one" });
		}
		const stream = route.handler(chunks);
		const envelope = route.get("/").handler(() => respond(chunks()));
		expectTypeOf<InferClientResponse<typeof stream>["body"]>().toEqualTypeOf<
			AsyncIterable<{
				data: { count: number };
				id?: string;
				event?: string;
				retry?: number;
			}>
		>();
		expectTypeOf<
			InferClientResponse<typeof envelope>["status"]
		>().toEqualTypeOf<200>();
		expectTypeOf<InferClientResponse<typeof envelope>["body"]>().toEqualTypeOf<
			InferClientResponse<typeof stream>["body"]
		>();
	});

	it("infers the body of a response that has one of several statuses", () => {
		const saved = route
			.put("/")
			.handler(({ respond }) =>
				respond({ id: "1" }, { status: Math.random() > 0.5 ? 200 : 201 }),
			);
		type Client = InferClientResponse<typeof saved>;
		expectTypeOf<Client["status"]>().toEqualTypeOf<200 | 201>();
		expectTypeOf<Client["body"]["id"]>().toBeString();
	});

	it("infers plain bodies and envelopes per returned member", () => {
		const mixed = route
			.get("/")
			.handler(() =>
				Math.random() > 0.5
					? { id: "one" }
					: respond({ queued: true }, { status: 202 }),
			);
		type Client = InferClientResponse<typeof mixed>;
		expectTypeOf<Client["status"]>().toEqualTypeOf<200 | 202>();
		expectTypeOf<Extract<Client, { status: 200 }>["body"]>().toEqualTypeOf<{
			readonly id: "one";
		}>();
		const statusField = route.handler(() => ({ status: 201, body: "ok" }));
		expectTypeOf<InferClientResponse<typeof statusField>>().toEqualTypeOf<{
			status: 200;
			body: { readonly status: 201; readonly body: "ok" };
			headers: Record<string, string>;
			cookies: readonly string[];
		}>();
	});
});

describe("route metadata", () => {
	type Access = { access: "public" | "admin" };
	const base = route.$meta<Access>();

	it("types middleware route meta as the shape, with the keys set before it", () => {
		const authorize = base.defineMiddleware(({ route, next }) => {
			expectTypeOf(route.meta).toEqualTypeOf<Partial<Access> | undefined>();
			return next();
		});
		base
			.use(authorize)
			.use(({ route, next }) => {
				expectTypeOf(route.meta).toEqualTypeOf<Partial<Access> | undefined>();
				return next();
			})
			.meta({ access: "admin" })
			.use(({ route, next }) => {
				expectTypeOf(route.meta).toEqualTypeOf<Access>();
				return next();
			});
		route
			.$meta<{ access: "owner" }>()
			// @ts-expect-error The route meta does not match the middleware shape.
			.use(authorize);
	});

	it("types implementer middleware route meta from the contract shape", () => {
		const contractBase = contractRoute.$meta<Access>();
		const contract = {
			list: contractBase.get("/").meta({ access: "public" }),
			create: contractBase.post("/"),
		};
		const posts = implement(contract).use(({ route, next }) => {
			expectTypeOf(route.meta).toEqualTypeOf<Partial<Access> | undefined>();
			return next();
		});
		posts.routes.list.use(({ route, next }) => {
			expectTypeOf(route.meta).toEqualTypeOf<Access>();
			return next();
		});
	});
});

describe("guards", () => {
	const Unauthorized = routeError("UNAUTHORIZED", { status: 401 });

	it("receive everything but the input, and type what runs after them", () => {
		route
			.$context<{ db: string }>()
			.error(Unauthorized)
			.post("/orgs/:org")
			.body(type<{ title: string }>())
			.guard(({ request, context, errors, route: _route, ...rest }) => {
				expectTypeOf(request).toEqualTypeOf<HttpRequest>();
				expectTypeOf(rest).toEqualTypeOf<{}>();
				if (!context.db) throw errors.UNAUTHORIZED();
				// @ts-expect-error It has only what every runtime shares.
				void new Request(request);
				return { context: { user: 1 } };
			})
			.guard(({ context }) => {
				expectTypeOf(context.user).toEqualTypeOf<number>();
			})
			.use(({ context, body, params, next }) => {
				expectTypeOf(context.user).toEqualTypeOf<number>();
				expectTypeOf(body).toEqualTypeOf<{ title: string }>();
				return next({ context: { org: params.org } });
			})
			.handler(({ context, request }) => {
				expectTypeOf(request).toEqualTypeOf<HttpRequest>();
				expectTypeOf(context.user).toEqualTypeOf<number>();
				return context.org;
			});
	});

	it("can only return context to add, so a check that returns a boolean isn't ignored", () => {
		const isAdmin = Math.random() > 0.5;
		// @ts-expect-error A guard rejects by throwing.
		route.guard(() => isAdmin);
		// @ts-expect-error A guard rejects by throwing.
		route.guard(async () => isAdmin);
		// @ts-expect-error Values are added under `context`.
		route.guard(() => ({ user: "Ada" }));
		// @ts-expect-error A guard can't answer the request.
		route.guard(() => respond("ok"));
	});

	it("add context that only some paths return as optional", () => {
		route
			.$context<{ org: number }>()
			.guard(({ request }) => {
				if (request.method === "GET") return;
				return { context: { user: "Ada", org: "acme" } };
			})
			.handler(({ context }) => {
				expectTypeOf(context.user).toEqualTypeOf<string | undefined>();
				expectTypeOf(context.org).toEqualTypeOf<string | number>();
			});
	});

	it("can't be added after use(), whose context they wouldn't have", () => {
		const used = route.use(({ next }) => next());
		// @ts-expect-error It runs before `.use()`.
		used.guard(() => {});
		const contract = { get: contractRoute.get("/").response(type<string>()) };
		const tree = implement(contract).use(({ next }) => next());
		// @ts-expect-error It runs before `.use()`.
		void tree.guard;
		// @ts-expect-error It runs before `.use()`.
		void tree.routes.get.guard;
	});
});

describe("middleware responses", () => {
	type User = { id: string };
	const user: User = { id: "1" };
	const findUser = (): User | undefined => user;

	it("requires middleware to return a response", () => {
		route.use(({ next }) => next());
		route.use(() => respond("cached"));
		// @ts-expect-error Middleware must return a response.
		route.use(({ next }) => {
			void next();
		});
		// @ts-expect-error A plain value is not a response.
		route.use(() => "stopped");
		route.use(async ({ next }) => {
			const response = await next();
			expectTypeOf(response.status).toEqualTypeOf<number>();
			expectTypeOf(response.body).toEqualTypeOf<unknown>();
			return response;
		});
	});

	it("infers responses returned synchronously on one branch and from next() on another", () => {
		route
			.use(({ respond, next }) =>
				Math.random() > 0.5 ? respond("cached") : next({ context: { user } }),
			)
			.get("/")
			.handler(({ context }) => {
				expectTypeOf(context.user).toEqualTypeOf<User>();
				return "ok";
			});
		const defined = route.defineMiddleware(({ respond, next }) =>
			Math.random() > 0.5 ? respond("cached") : next({ context: { user } }),
		);
		route
			.use(defined)
			.get("/")
			.handler(({ context }) => {
				expectTypeOf(context.user).toEqualTypeOf<User>();
				return "ok";
			});
	});

	it("receives respond limited to the statuses the route defines", () => {
		const cached = route
			.response(type<string>())
			.response(noBody())
			.use(({ respond }) => {
				if (Math.random() > 0.5) return respond(undefined, { status: 204 });
				// @ts-expect-error The route does not define status 404.
				return respond(undefined, { status: 404 });
			})
			.get("/");
		cached.handler(({ respond }) => respond("ok"));
		cached.handler(({ respond }) => respond(undefined, { status: 204 }));
		// @ts-expect-error The route does not define status 201.
		cached.handler(({ respond }) => respond("ok", { status: 201 }));
	});

	it("types the context of later middleware and the handler with injected values", () => {
		route
			.use(async ({ next }) => {
				if (Math.random() > 0.5) return respond("cached");
				return next({ context: { user } });
			})
			.use(async ({ next }) => {
				const response = await next({ context: { tenant: "t" } });
				return { ...response, headers: { "x-cache": "miss" } };
			})
			.use(({ next }) => next({ context: { maybeUser: findUser() } }))
			.get("/")
			.handler(({ context }) => {
				expectTypeOf(context.user).toEqualTypeOf<User>();
				expectTypeOf(context.tenant).toEqualTypeOf<string>();
				expectTypeOf(context.maybeUser).toEqualTypeOf<User | undefined>();
				return "ok";
			});
	});
});
