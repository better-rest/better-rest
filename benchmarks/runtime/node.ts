// Serves the routes of http.ts with `@better-rest/server/node`. Runs under Node and Bun.
import { createApp } from "@better-rest/server/node";
import { createServer } from "node:http";
import { context, contextRoutes, routes, servesContext } from "./http.ts";
import { nodeStacks, stackName } from "./interceptors.ts";

const interceptors = nodeStacks[stackName];
if (!interceptors) throw new Error(`Unknown BENCH_STACK ${stackName}.`);

const app = servesContext
	? createApp({ ...routes, ...contextRoutes }, { interceptors, context })
	: createApp(routes, { interceptors });

createServer(app).listen(Number(process.env.PORT ?? 3000));
