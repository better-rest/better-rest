import { createClient } from "@rest-rpc/core";
import { createTanstackQueryUtils } from "@rest-rpc/tanstack-query";
import { router } from "../crud/router.ts";

export const client = createClient(router, {
	origin: "http://localhost",
	headers: { authorization: () => "Bearer token" },
});
export const queryUtils = createTanstackQueryUtils(client);
