import { createApp } from "@better-rest/server";
import { router } from "./router.ts";

export default createApp(router, {
	context: (request) => ({
		headers: request.headers,
		db: { findUser: async () => ({ id: "1", name: "Ada", roles: ["writer"] }) },
	}),
});
