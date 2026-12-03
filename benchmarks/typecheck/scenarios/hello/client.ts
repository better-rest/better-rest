import { createClient } from "@rest-rpc/core";
import type { router } from "./router.ts";

export const client = createClient({} as typeof router, {
	origin: "http://localhost",
});
