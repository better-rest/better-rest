import { route } from "@better-rest/server";
import type { User } from "./models.ts";

declare const currentUser: User;

export const authenticated = route
	.error("UNAUTHORIZED", { status: 401 })
	.use(({ next }) => next({ context: { user: currentUser } }));
