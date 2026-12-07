import { createClient } from "@better-rest/core";
import { router } from "./router.ts";

export const client = createClient(router, { origin: "http://localhost" });
