# Contributing

Thanks for your interest in improving `better-rest`. Read below for details on how to contribute to the project. All kinds of contributions are welcome, including bug reports, feature requests, documentation improvements, and code contributions.

## Requirements

- Node 24 or later.
- pnpm for dependency management.
- Bun, which the tests also run on.

## Workflow

1. Fork the repository.
2. Clone your fork locally.
3. Install dependencies:

```sh
pnpm install
```

4. Create a branch for your change.

```sh
git checkout -b my-feature-branch
```

5. Make your changes.

## Public API

The public API of each published package is its root entry point and the subpaths that the docs show,
such as `@better-rest/server/node`. Other subpaths are internal, and their exports are not public API
unless they are also re-exported from the package root. List a new public subpath in
`scripts/check-public-api-docs.ts`, which checks its API docs.

- Do not use wildcard exports from public entry points. Export each public symbol explicitly so the public surface is reviewable.
- Every exported declaration in a public entry point must have a TSDoc comment on the declaration itself, not on the re-export.
- Functions exported from a public entry point must be regular function declarations, not arrow functions, so generated API references can identify them as functions. Non-exported functions should be arrow functions by default.

## Verification

6. Verify the relevant behavior:

```sh
pnpm run lint
pnpm run typecheck
pnpm run test
pnpm run test:bun
```

7. If the change affects published package behavior, types, exports, or docs-visible functionality, add a changeset:

```sh
pnpm changeset
```

8. Update documentation for user-facing changes.
9. Commit your work. Prefer conventional commit messages. However as commits will be squashed, the PR title and description are more important than the commit messages. Use the PR title and description to describe your change in detail.
10. Push your branch to your fork.
11. Open a pull request.
