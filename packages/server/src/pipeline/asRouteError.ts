import { RouteError } from "@better-rest/core";
import { InternalServerError } from "./errors.ts";

export const asRouteError = (error: unknown): RouteError =>
	error instanceof RouteError
		? error
		: new InternalServerError({ cause: error });
