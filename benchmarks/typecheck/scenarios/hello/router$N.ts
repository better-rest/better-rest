import { route, type as schema } from "@better-rest/server";

export const router$N = {
	procedure1: route
		.get()
		.query(schema<{ who$N: string }>())
		.handler(({ query }) => `hello ${query.who$N}`),
	procedure2: route
		.body(schema<{ id$N: string }>())
		.handler(({ body }) => ({ id: body.id$N })),
	nested: {
		procedure1: route
			.get()
			.query(schema<{ who$N: string }>())
			.handler(({ query }) => `hello ${query.who$N}`),
		procedure2: route
			.body(schema<{ id$N: string }>())
			.handler(({ body }) => ({ id: body.id$N })),
		nested: {
			procedure1: route
				.get()
				.query(schema<{ who$N: string }>())
				.handler(({ query }) => `hello ${query.who$N}`),
			procedure2: route
				.body(schema<{ id$N: string }>())
				.handler(({ body }) => ({ id: body.id$N })),
		},
	},
};
