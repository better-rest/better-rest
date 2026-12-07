import { createClient } from "@better-rest/core";
import type { router } from "./router.ts";

export const client = createClient({} as typeof router, {
	origin: "http://localhost",
});
