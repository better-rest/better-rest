import { contractRoute } from "../contract/routeBuilder.ts";
import { noBody } from "../contract/noBody.ts";
import { type } from "../standard-schema/type.ts";
import { routeError } from "../contract/routeError.ts";
import { sse } from "../contract/sse.ts";
import { createClient } from "./createClient.ts";
import type { FetchOptions, InferClientRequest } from "./request.ts";
import type {
	InferClientError,
	InferClientErrors,
	InferClientResponse,
	InferClientStreamData,
} from "./response.ts";
import type { ExtraHeaders } from "../contract/request.ts";

describe("createClient types", () => {
	it("allows empty requests and optional or guaranteed segmented headers", () => {
		const empty = createClient(contractRoute.get("/").response(noBody()));
		empty();
		const contract = contractRoute
			.get("/")
			.headers(type<{ token: string; optional?: string }>())
			.response(noBody());
		const literal = createClient(contract, {
			headers: { token: "value" },
		});
		const asyncProvider = createClient(contract, {
			headers: { token: async () => "value" },
		});
		const optionalProvider = createClient(contract, {
			headers: { token: (): string | undefined => undefined },
		});
		const optionalPromise = createClient(contract, {
			headers: { token: Promise.resolve<string | undefined>(undefined) },
		});
		expectTypeOf(literal).parameter(0).toEqualTypeOf<
			| {
					headers?: { token?: string; optional?: string } & ExtraHeaders;
					fetchOptions?: FetchOptions;
			  }
			| undefined
		>();
		literal();
		expectTypeOf(asyncProvider)
			.parameter(0)
			.toEqualTypeOf<Parameters<typeof literal>[0]>();
		// @ts-expect-error A promise of undefined cannot guarantee the required token.
		optionalPromise({});
		optionalProvider({ headers: { token: "value" } });
		// @ts-expect-error An optional provider cannot guarantee the required token.
		optionalProvider({});
	});

	it("sends headers the route doesn't define with the defined ones", () => {
		const get = contractRoute
			.get("/")
			.headers(type<{ authorization: string; "x-tenant"?: string }>())
			.response(noBody());
		const client = createClient({ get, health: contractRoute.get("/health") });
		client.get({ headers: { authorization: "token", "x-trace-id": 1 } });
		client.health({ headers: { "x-trace-id": "trace" } });
		// @ts-expect-error A defined header is still required.
		client.get({ headers: { "x-trace-id": "trace" } });
		// @ts-expect-error A defined header keeps its type.
		client.get({ headers: { authorization: 1 } });
		// @ts-expect-error Header names are lowercase, as the server receives them.
		client.get({ headers: { authorization: "token", "X-Trace-Id": "trace" } });
	});

	it("uses schema inputs for arguments and schema outputs for results", () => {
		const contract = {
			length: contractRoute
				.body(type((value: string) => Number(value)))
				.response(type((value: string) => value.length)),
		};
		const client = createClient(contract);
		expectTypeOf(client.length).parameter(0).toEqualTypeOf<{
			body: string;
			headers?: ExtraHeaders;
			fetchOptions?: FetchOptions;
		}>();
		expectTypeOf(client.length).returns.resolves.toEqualTypeOf<{
			status: 200;
			body: number;
			headers: Record<string, string>;
			cookies: readonly string[];
		}>();
		// @ts-expect-error Requests use the schema input, not its transformed output.
		client.length({ body: 1 });
	});

	it("narrows response envelopes by their defined status", async () => {
		const client = createClient(
			contractRoute
				.get()
				.response(type<{ name: string }>())
				.response(type<{ id: string }>(), { status: 201 }),
		);
		const response = await client();
		if (response.status === 200)
			expectTypeOf(response.body).toEqualTypeOf<{ name: string }>();
		else expectTypeOf(response.body).toEqualTypeOf<{ id: string }>();
	});

	it("infers the type helpers from client route functions like from routes", () => {
		const get = contractRoute
			.get("/:id")
			.headers(type<{ authorization: string; tenant: string }>())
			.error(routeError("NOT_FOUND", { status: 404 }))
			.response(type<{ name: string }>());
		const events = contractRoute.get("/events").response(sse(type<number>()));
		const clientHeaders = { authorization: "token" };
		const client = createClient({ get, events }, { headers: clientHeaders });
		expectTypeOf<InferClientRequest<typeof client.get>>().toEqualTypeOf<
			InferClientRequest<typeof get, typeof clientHeaders>
		>();
		expectTypeOf<InferClientRequest<typeof client.events>>().toEqualTypeOf<
			InferClientRequest<typeof events>
		>();
		expectTypeOf<InferClientResponse<typeof client>["get"]>().toEqualTypeOf<
			InferClientResponse<typeof get>
		>();
		expectTypeOf<InferClientError<typeof client.get>>().toEqualTypeOf<
			InferClientError<typeof get>
		>();
		expectTypeOf<
			InferClientError<typeof client.events>
		>().toEqualTypeOf<Error>();
		expectTypeOf<InferClientErrors<typeof client>>().toEqualTypeOf<{
			get: InferClientError<typeof get>;
			events: Error;
		}>();
		expectTypeOf<
			InferClientStreamData<typeof client.events>
		>().toEqualTypeOf<number>();
	});

	it("types a custom fetch, whose route has a resolved path", () => {
		const contract = { get: contractRoute.get("/") };
		createClient(contract, { fetch: globalThis.fetch });
		createClient(contract, {
			fetch: (request, init, route) => {
				expectTypeOf(route.path).toEqualTypeOf<`/${string}`>();
				return fetch(request, init);
			},
		});
		const workersFetch = async (_request: Request, _env: { DB: string }) =>
			new Response();
		// @ts-expect-error The second argument is the fetch options, not the environment.
		createClient(contract, { fetch: workersFetch });
	});
});
