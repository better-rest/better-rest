import { createClient } from "@rest-rpc/core";
import { router } from "../crud/router.ts";

export const client = createClient(router, {
	origin: "http://localhost",
	headers: { authorization: () => "Bearer token" },
});
