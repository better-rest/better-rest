import { createApp } from "@rest-rpc/server";
import { router } from "./router.ts";

export default createApp(router, {
	context: (request) => ({ headers: request.headers }),
});
