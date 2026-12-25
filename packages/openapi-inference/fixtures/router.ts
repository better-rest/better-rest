import { route } from "@better-rest/server";
import type { Notification } from "./models.ts";
import { posts } from "./posts.ts";

declare const notifications: Notification[];

export const router = {
	posts,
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
