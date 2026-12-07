import {
	route,
	type InferServerHandler,
	type InferServerRequest,
	type InferServerResponse,
} from "@better-rest/server";
import * as z from "zod";

const input = z.object({
	title: z.string(),
	body: z.string(),
	draft$N: z.boolean(),
});

const createDefinition = route
	.post("/posts$N")
	.body(input)
	.response(input.extend({ id: z.string() }), { status: 201 });
const updateDefinition = route
	.patch("/posts$N/:id")
	.body(input.partial())
	.error("POST_NOT_FOUND", { status: 404 });
const definitions = {
	search: route
		.get("/posts$N/search")
		.query(z.object({ text: z.string() }))
		.response(z.array(z.object({ id: z.string(), title: z.string() }))),
};

const createPost: InferServerHandler<typeof createDefinition> = ({
	body,
	respond,
}) => respond({ id: crypto.randomUUID(), ...body }, { status: 201 });

const updatePost = ({
	params,
	body,
	errors,
}: InferServerRequest<typeof updateDefinition>) => {
	if (!body.title) throw errors.POST_NOT_FOUND();
	return { id: params.id, ...body };
};

const handlers: InferServerHandler<typeof definitions> = {
	search: ({ query }) => [{ id: "1", title: query.text }],
};

export type Responses = InferServerResponse<typeof definitions>;

export const posts$N = {
	create: createDefinition.handler(createPost),
	update: updateDefinition.handler(updatePost),
	search: definitions.search.handler(handlers.search),
};
