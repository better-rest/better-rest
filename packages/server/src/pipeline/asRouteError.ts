import { RouteError } from "@better-rest/core";
import { InternalServerError } from "./errors.ts";

export type ErrorResponse = {
	readonly code: string;
	readonly message: string;
	readonly status: number;
	readonly data: unknown;
	readonly headers: Readonly<Record<string, unknown>>;
	readonly cookies?: readonly string[];
};

export const asRouteError = (error: unknown): RouteError =>
	error instanceof RouteError
		? error
		: new InternalServerError({ cause: error });
