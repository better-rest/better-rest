import { route } from "@better-rest/server";
import type { Account, Notification } from "./models.ts";
import { posts } from "./posts.ts";

declare const account: Account;
declare const notifications: Notification[];

export const router = {
	posts,
	account: route.get("/account").handler(() => account),
	notifications: route.get("/notifications").handler(async function* () {
		yield* notifications;
	}),
	avatar: route.get("/avatar").handler(() => new Blob()),
	export: route
		.get("/export")
		.handler(({ respond }) =>
			respond("id,title", { headers: { "content-type": "text/csv" } }),
		),
	proxy: route.get("/proxy").handler(() => new Response("ok")),
};
