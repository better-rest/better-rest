import { client } from "./client.ts";

const r = client.router$N;
const a: string = (await r.procedure1({ query: { who$N: "world" } })).body;
const b: { id: string } = (await r.procedure2({ body: { id$N: "1" } })).body;
const c: string = (await r.nested.procedure1({ query: { who$N: "world" } }))
	.body;
const d: { id: string } = (await r.nested.procedure2({ body: { id$N: "1" } }))
	.body;
const e: string = (
	await r.nested.nested.procedure1({ query: { who$N: "world" } })
).body;
const f: { id: string } = (
	await r.nested.nested.procedure2({ body: { id$N: "1" } })
).body;
export { a, b, c, d, e, f };
