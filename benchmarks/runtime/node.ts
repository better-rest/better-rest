// Serves the routes of http.ts on Node.
import { createApp } from "@better-rest/server/node";
import { createServer } from "node:http";
import { context, contextRoutes, routes, servesContext } from "./http.ts";

const app = servesContext
	? createApp({ ...routes, ...contextRoutes }, { context })
	: createApp(routes);

createServer(app).listen(Number(process.env.PORT ?? 3000));
