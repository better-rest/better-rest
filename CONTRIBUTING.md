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

5. Make your changes, and update the documentation for user-facing ones. [AGENTS.md](AGENTS.md) has the rules for the public API, tests and docs.
6. Run every check, or only some of the scripts it consists of:

```sh
pnpm run check
```

7. If the change affects published package behavior, types, exports, or docs-visible functionality, add a changeset:

```sh
pnpm changeset
```

8. Commit your work. Prefer conventional commit messages. However as commits will be squashed, the PR title and description are more important than the commit messages. Use the PR title and description to describe your change in detail.
9. Push your branch to your fork.
10. Open a pull request.
