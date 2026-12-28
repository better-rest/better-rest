import { contractRoute } from "../contract/routeBuilder.ts";
import { noBody } from "../contract/noBody.ts";
import type { FetchArgs } from "./request.ts";

describe("client request inference", () => {
	it("allows omitted arguments for routes without request input", () => {
		const empty = contractRoute.get("/").response(noBody());
		type Args = FetchArgs<(typeof empty)["~betterrest"]>;
		expectTypeOf<[]>().toExtend<Args>();
		expectTypeOf<[{ fetchOptions: { cache: "no-store" } }]>().toExtend<Args>();
		expectTypeOf<[{ body: string }]>().not.toExtend<Args>();
	});
});
