import { route, sse, sseEvent } from "@better-rest/server";
import * as z from "zod";

const notification = z.object({
	id: z.string(),
	message: z.string(),
	kind$N: z.enum(["like", "comment"]),
});

export const notifications$N = {
	inferred: route.get("/notifications$N").handler(async function* ({ signal }) {
		for (let id = 0; id < 3 && !signal.aborted; id++)
			yield {
				id: String(id),
				message: "Ada liked your post",
				kind$N: "like" as const,
			};
	}),
	defined: route
		.get("/notifications$N/defined")
		.query(z.object({ since: z.string().optional() }))
		.response(sse(notification))
		.handler(async function* ({ query }) {
			yield sseEvent(
				{
					id: query.since ?? "0",
					message: "Hello",
					kind$N: "comment" as const,
				},
				{ id: "0" },
			);
		}),
	events: route.get("/notifications$N/events").handler(async function* () {
		yield sseEvent({ count$N: 1 }, { event: "count", id: "1" });
	}),
};
