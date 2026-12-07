import { createClient } from "@better-rest/core";
import { contract } from "./contract.ts";

export const client = createClient(contract, { origin: "http://localhost" });
