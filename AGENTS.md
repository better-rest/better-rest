# AGENTS.md

`better-rest` is type-safe REST APIs for TypeScript, used as the framework or as a library in another one. Implementation-first is the recommended approach and what the docs show; contract-first is also supported. It's before 1.0, so breaking changes are fine and need no compatibility shims.

- `packages/core` (`@better-rest/core`): contracts and the client.
- `packages/server` (`@better-rest/server`): routes, serving and validation. An app takes a Fetch `Request`. On Node, `@better-rest/server/node` reads and writes Node's own request and response, without Fetch.
- `packages/openapi` (`@better-rest/openapi`): OpenAPI documents. `@better-rest/openapi/infer` infers responses from TypeScript types with the compiler API, so only it imports `typescript`, an optional peer.
- `packages/tanstack-query` (`@better-rest/tanstack-query`): TanStack Query options and keys.
- `declarations/`: exports values built with the public API, and fails its typecheck when an exported type can't be named from a package entry point. Add a case when the public API gains a builder stage or result type.
- `content/`: the docs, in MDX with [Blume](https://useblume.dev/).

## Working

- `pnpm run check` runs everything: lint, typecheck (tests included), tests, API docs, README sync, docs validation and the docs build.
- Commit hooks format the code. Don't run formatters or make formatting-only edits.
- A command that exits successfully succeeded. Don't report its warnings.
- A dependency the repo doesn't have, such as a framework used in an example, doesn't block checking something: install it in a scratch directory without changing `package.json` or the lockfile, and delete it after.

## Public API

- The public API is each package root and the subpaths that the docs show, such as `@better-rest/server/node`. Other subpaths are internal. List a new public one in `scripts/check-public-api-docs.ts`.
- Export each public symbol by name, never with `export *`.
- Each exported declaration has a TSDoc comment on the declaration itself, not the re-export. Internal declarations have none.
- A `//` comment gives a reason the code doesn't show.
- Exported functions are `function` declarations, which the API reference needs. Other functions are arrow functions.
- Export what needs the route definition or the framework's internals. Export another feature only when many APIs need it and users would have little reason to write it differently.
- Included middleware, such as `cors()`, has its own subpath. Users should be able to write the same themselves, so if they couldn't, something is probably wrong with the public API.
- Everything else belongs in the user's code or a specialized library. The docs can show either as a recipe, which states what it assumes.

## Tests

- A test pins what users rely on: documented behavior, and misuse whose outcome matters for correctness or security. Don't pin error messages, internal state, ordering or undocumented edge cases.
- Tests run on Node (`pnpm run test`) and Bun (`pnpm run test:bun`). Cases that serve requests go in `packages/server/tests/conformance`, which serves each on Node with `@better-rest/server/node` and with `fetch` through srvx, and on Bun with `fetch` and with Bun's router. Loosen an assertion only where the runtime decides the behavior.
- Test through public entry points. Test an internal function only for logic that's hard to reach otherwise.
- Reject incorrect API use with a type error where possible, pinned by a type test, and name the error only when TypeScript's own wouldn't explain it. Add a runtime check only for what types can't express, failing as early as possible, such as when routes compile.

## Docs

- Document how to use the library, not edge cases or misuse nobody would look up.
- Name an invariant or caveat with the term people search for, in the prose where it reads naturally. Don't add search keywords for terms the page doesn't use.
- Document options as a type whose fields carry the source's TSDoc, without its links.
- Link a technical term where it first appears on a page, when the reader may not know it yet. Don't link within the same page or write "See [...]", "see below" or "for more details".
- A call resolves only with a successful response, so check `status` only to narrow between success statuses.

### Cheatsheet

- The root `README.md` is the cheatsheet. Edit only it, then run `pnpm run readme:sync`, which writes the package READMEs and `content/docs/cheatsheet.mdx` and regenerates `## Contents`. Update it when a public API change affects an example; otherwise a docs task means `content/docs/`.
- Keep it valid MDX: no HTML comments, and no `<` or `{` in prose outside code.
- Each section is a task: a sentence or two, a line of links to the docs pages it summarizes, and an example that type-checks when copied, imports included. Nothing checks this automatically, so type-check a changed example yourself.
- An example shows only its subject: a response the client sees uses an in-process app and client with `fetch: app.fetch` and logs the result; a route or type shows only the routes; serving shows only the serving code; client code builds on the Browser Clients files. Show every file when the file split is the point.
- Name a file in a first-line `// file.ts` comment, which the sync turns into the block title.

### Examples

- `content/docs/` code isn't type-checked and shows only the part a section is about. Use `twoslash` only where inferred types are the point, hide its setup with `// ---cut---`, and add no `^?` queries. Title a block that is a whole file or that the prose refers to (` ```ts client.ts `).
- Use a blog API: posts `{ id, title, body }`, users, and notifications for streams. JSON and status 200 unless the example is about content types or statuses. Comment only what the code doesn't show, such as a request, an inferred type or an output.
- Files: `router.ts` exports `router`, the route tree; `server.ts` serves it; `contract.ts` exports `getContract()` returning `extractContract(router)`, imported as a macro, or `const contract` when contract-first; `client.ts` exports `client` and `queryUtils`.
- "Router" means the route tree. Write "the framework's router" for a framework's.
- A route is named by its key (`{ posts: { get } }`), functions by a verb and a noun (`findPost`), a partial route for type helpers `<key>Definition`, and a builder by what it adds (`base`, `authenticated`), never `app`.
