import { createClient } from "@rest-rpc/core";
import { contract } from "./contract.ts";

export const client = createClient(contract, { origin: "http://localhost" });
