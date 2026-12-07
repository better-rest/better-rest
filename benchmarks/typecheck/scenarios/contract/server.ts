import { createApp } from "@better-rest/server";
import { router } from "./router.ts";

export default createApp(router, {
	context: (request) => ({ headers: request.headers }),
});
