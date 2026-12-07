import { createClient } from "@better-rest/core";
import { createTanstackQueryUtils } from "@better-rest/tanstack-query";
import { router } from "../crud/router.ts";

export const client = createClient(router, {
	origin: "http://localhost",
	headers: { authorization: () => "Bearer token" },
});
export const queryUtils = createTanstackQueryUtils(client);
