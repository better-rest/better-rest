import {
	createClient,
	extractContract,
	route as contractRoute,
} from "@better-rest/core";
import {
	defineAppMiddleware,
	createApp,
	form,
	implement,
	noBody,
	raw,
	route,
	RequestValidationIssues,
	routeError,
	sse,
	toSentIssues,
	type,
} from "@better-rest/server";
import { createToolsFromRoutes, mergeTools } from "@better-rest/server/tools";
import { createTanstackQueryUtils } from "@better-rest/tanstack-query";

const Unauthorized = routeError("UNAUTHORIZED", { status: 401 });
const schema = type<{ name: string }>();

export const prefixed = route.prefix("/api");
export const withContext = route.$context<{ user: string }>();
export const withHeaders = route.headers(type<{ authorization: string }>());
export const withQuery = route.query(type<{ page: string }>());
export const withParams = route.get("/:id").params(type<{ id: string }>());
export const withBody = route.post("/items").body(schema);
export const withBodyContentType = route
	.put("/items")
	.headers(type<{ "content-type": "text/csv" }>())
	.body(type<string>());
export const formBody = form(schema);
export const withForm = route.post("/items").body(form(schema));
export const patched = route.patch();
export const deleted = route.delete("/items/:id");
export const withMetaShape = route.$meta<{ cacheKey: string }>();
export const withMeta = withMetaShape.meta({ cacheKey: "items" });
export const withOpenApi = route.openAPI({ summary: "Items" });
export const withResponse = route.get().response(schema);
export const withStatusResponse = route.get().response(schema, { status: 201 });
export const withContentTypeResponse = route.get().response(type<string>(), {
	headers: type<{ "content-type": "text/csv" }>(),
});
export const withEmptyResponse = route.get().response(noBody());
export const withStreamResponse = route.get().response(sse(schema));
export const withRawResponse = route.get().response(raw());
export const contractRaw = contractRoute.get("/raw").response(raw());
export const withErrorClass = route.error(Unauthorized);
export const withErrorCode = route.error("NOT_FOUND", { status: 404 });
export const withMiddleware = route.use(({ next }) => next());
export const withGuard = route.guard(() => ({ context: { requestId: "1" } }));
export const withCheckingGuard = route.guard(() => {});
export const respondingMiddleware = route
	.response(schema)
	.response(noBody())
	.use(async ({ respond, next }) =>
		Math.random() > 0.5 ? respond(undefined, { status: 204 }) : next(),
	);
export const respondingWithDefaultStatus = route
	.get("/default-status")
	.response(schema)
	.handler(({ respond }) => respond({ name: "default" }));
export const responding = respondingMiddleware
	.get("/responding")
	.handler(({ respond }) => respond(undefined, { status: 204 }));

export const authenticated = route
	.prefix("/protected")
	.$context<{ user: string }>()
	.headers(type<{ authorization: string }>())
	.error(Unauthorized)
	.use(({ next }) => next())
	.$context<{ tenant: string }>();

export const timing = route.defineMiddleware(({ next }) => next());
export const injecting = route.defineMiddleware(({ next }) =>
	next({ context: { requestId: "1" } }),
);
export const injected = route.use(injecting);
export const definedGuard = authenticated.defineGuard(
	({ request, context }) => ({
		context: { address: request.headers.get("x-address"), by: context.user },
	}),
);
export const guarded = route
	.$context<{ user: string; tenant: string }>()
	.error(Unauthorized)
	.guard(definedGuard);
export const baseMiddleware = authenticated.defineMiddleware(
	({ headers, next }) => next({ context: { user: headers.authorization } }),
);

export const getItem = authenticated
	.use(baseMiddleware)
	.get("/items/:id")
	.handler(({ params, context }) => ({
		id: params.id,
		user: context.user,
	}));
export const router = {
	items: {
		get: getItem,
		list: route.get("/items").handler(() => [] as string[]),
	},
};

export const contractBase = contractRoute
	.$meta<{ cacheKey: string }>()
	.prefix("/users")
	.headers(type<{ authorization: string }>())
	.error(Unauthorized);
export const getUserContract = contractBase
	.get("/:id")
	.response(type<{ id: string }>())
	.meta({ cacheKey: "user" })
	.openAPI({ summary: "Get user" });
export const contract = {
	users: {
		get: getUserContract,
		list: contractBase
			.get()
			.query(type<{ page: string }>())
			.response(type<string[]>()),
		create: contractBase
			.post()
			.body(type<{ name: string }>())
			.response(type<{ id: string }>()),
		events: contractBase
			.get("/events")
			.response(sse(type<{ message: string }>())),
	},
};

export const implemented = implement(contract);
export const implementedContext = implement(contract).$context<{
	user: string;
}>();
export const implementedMiddleware = implement(contract).use(({ next }) =>
	next(),
);
export const implementedGuard = implement(contract).guard(() => {});
export const implementedLeafGuard = implement(contract).routes.users.get.guard(
	() => ({
		context: { requestId: "1" },
	}),
);
export const implementedRouter = implement({ user: getUserContract })
	.$context<{ user: string }>()
	.router({ user: ({ params }) => ({ id: params.id }) });
export const accessLog = defineAppMiddleware(({ next }) => next());
export const loggedApp = createApp(
	{ get: route.get("/").handler(() => "ok") },
	{ middleware: [accessLog] },
);
export const implementedLeaf = implement(contract).routes.users.get.$context<{
	tenant: string;
}>();
export const implementedRoute = implement(contract).routes.users.get.handler(
	({ params }) => ({ id: params.id }),
);

export const app = createApp(router, {
	context: { user: "user", tenant: "tenant" },
});
export const toolsFromRoutes = createToolsFromRoutes(router);
export const mergedTools = mergeTools(toolsFromRoutes);
export const extractedContract = extractContract(router);
export const serverClient = createClient(extractedContract, {
	origin: "http://localhost",
});
export const client = createClient(contract, { origin: "http://localhost" });

export const queryUtils = createTanstackQueryUtils(client);
const authorization = { authorization: "token" };
export const userQuery = queryUtils.users.get.queryOptions({
	request: { params: { id: "1" }, headers: authorization },
});
export const userKey = queryUtils.users.get.queryKey({
	params: { id: "1" },
	headers: authorization,
});
export const listKey = queryUtils.users.list.queryKey();
export const createMutation = queryUtils.users.create.mutationOptions();
export const usersPage = queryUtils.users.list.infiniteQueryOptions({
	request: (page: number) => ({
		query: { page: String(page) },
		headers: authorization,
	}),
	initialPageParam: 1,
	getNextPageParam: (_last, _all, page) => page + 1,
});

export const sentIssues = toSentIssues(
	new RequestValidationIssues({ body: [], query: [], params: [], headers: [] }),
);
