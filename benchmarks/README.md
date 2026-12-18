## Typecheck Benchmarks

Each scenario in `typecheck/scenarios/` is a small project of real use, such
as a blog API's resources with Zod schemas, a client calling them, TanStack
Query utils or contract-first routes. `typecheck/scenarios.ts` describes them
and how many copies of each resource a run checks.

```sh
pnpm bench:typecheck            # every scenario
pnpm bench:typecheck client     # scenarios whose names include "client"
pnpm bench:typecheck --save     # also write the results to typecheck/baseline.json
```

The scenario files type-check as they are, as part of `pnpm typecheck`, so they
break with the API instead of drifting from it. `$N` marks what each copy
changes: a file with `$N` in its name is written once per copy with `$N`
replaced by its index, and in other files each line with `$N` is repeated for
every copy.

Each scenario is checked with one checker (`--singleThreaded`), so `Types` and
`Instantiations` are the same between runs and don't depend on how files are
split between checkers. The cost of checking the imported packages alone is
subtracted. Compare `instantiations` and `types` with `baseline.json`, which the
runner prints as a percentage. Check time and memory vary between runs and
machines.

## HTTP Benchmarks

`runtime/http.ts` serves a few small routes with `createApp`, and
`runtime/run.ts` loads each with [bombardier](https://github.com/codesenberg/bombardier),
starting a fresh server per case. Requires `bun` and `bombardier` on `PATH`.

```sh
pnpm bench:http
```

The `ready` and `stream` cases serve a small JSON body and a three-event
stream behind each interceptor stack in `runtime/interceptors.ts`, such as
`ready / onError`. `none` is their baseline.

The `context function` case serves a route whose initial context comes from a
synchronous `context` function. Compare it with `ready / none`.

The `variant` cases each miss an optimization that a plain response or request
gets, such as a JSON response with a header. Compare them with the plain case,
such as `ready / none`, to find slow fallbacks.

Pass case names, or parts of them, to run only those cases:

```sh
pnpm bench:http query middleware
```

Set `BENCH_RUNTIME` to serve the routes with `createApp()` from `@better-rest/server/node`
instead of `createApp` on Bun's native router: `node` runs it on Node, and
`bun-node` on Bun's `node:http`.

```sh
BENCH_RUNTIME=node pnpm bench:http
```

Set `BENCH_SERVER` to load an executable compiled from `runtime/http.ts`
instead, such as one built with `bun compile`:

```sh
bun compile benchmarks/runtime/http.ts --outfile server
BENCH_SERVER=./server pnpm bench:http
```

Set `BENCH_PROFILE=1` to write a CPU profile of each case's server to
`benchmarks/profiles`. Profiled req/s are not comparable with unprofiled runs.
Bun's profiles sample JavaScript only, so work Bun does natively, such as
sending a buffered body, does not appear in them.

```sh
BENCH_PROFILE=1 pnpm bench:http "ready / onError"
```

It prints req/s and the server memory before and after each case. A full run
takes about eight minutes. Compare runs on the same machine only.
