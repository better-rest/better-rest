import { createClient } from "@rest-rpc/core";
import { router } from "./router.ts";

export const client = createClient(router, { origin: "http://localhost" });
