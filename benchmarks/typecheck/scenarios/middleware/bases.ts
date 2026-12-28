import { route, routeError } from "@better-rest/server";

type User = { id: string; name: string; roles: string[] };
type Db = { findUser: (token: string) => Promise<User | undefined> };

export const Unauthorized = routeError("UNAUTHORIZED", { status: 401 });
export const Forbidden = routeError("FORBIDDEN", { status: 403 });

export const base = route
	.$meta<{ access: "public" | "signed-in" | "posts:write" }>()
	.$context<{ db: Db; headers: Headers }>()
	.error(Unauthorized)
	.use(({ next }) => next({ context: { requestId: crypto.randomUUID() } }));

export const authenticated = base.use(async ({ context, errors, next }) => {
	const token = context.headers.get("authorization");
	const user = token ? await context.db.findUser(token) : undefined;
	if (!user) throw errors.UNAUTHORIZED();
	return next({ context: { user } });
});

export const requireRole = route
	.$meta<{ access: "public" | "signed-in" | "posts:write" }>()
	.$context<{ user: User }>()
	.error(Forbidden)
	.defineMiddleware(({ route, context, errors, next }) => {
		if (
			route.meta?.access === "posts:write" &&
			!context.user.roles.includes("writer")
		)
			throw errors.FORBIDDEN();
		return next();
	});
