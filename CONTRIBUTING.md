# Contributing to Oh My Pi Code

Thanks for helping. This page explains how work is planned, how to set up the repository and what a change needs before it is merged.

## Table of contents <!-- omit in toc -->

- [Issues](#issues)
- [Set up](#set-up)
- [Make a change](#make-a-change)
- [Further reading](#further-reading)

## Issues

GitHub issues are the backlog. Plans, open questions and follow-ups live there, not in the repository.

- Search the [open issues](https://github.com/pasquale95/oh-my-pi-code/issues) before opening a new one.
- For a bug, say what you did, what you expected and what happened. Include the output of **Oh My Pi Code: Show Logs** with secrets removed.
- For a larger change, open an issue first so the approach can be agreed before you write code.

## Set up

You need [Bun](https://bun.sh) 1.4.4, Node 22 or later with npm on `PATH`, and the [`omp` CLI](https://omp.sh/docs/quickstart) 19.4.8 or later. Clone the repository and install the dependencies:

```bash
git clone https://github.com/pasquale95/oh-my-pi-code.git
cd oh-my-pi-code
bun install --frozen-lockfile
```

Run the extension with **Run Extension** in the Run and Debug view, or `F5`. It opens an Extension Development Host with your build loaded.

## Make a change

Keep each pull request focused on one issue, and leave unrelated code alone.

1. Read the [Developer Guide](docs/contributing/developer-guide.md) before changing code. It holds the code layout, the layering rules and the conventions.
2. Add or update tests for the behaviour you change, and update the doc your change affects. If users will notice the change, add a line to [`CHANGELOG.md`](CHANGELOG.md) as described in the Developer Guide under [Changelog](docs/contributing/developer-guide.md#changelog).
3. Run the checks that CI runs, all listed in the Developer Guide under [Linting and formatting](docs/contributing/developer-guide.md#linting-and-formatting). Run `bun run test` for the tests, not plain `bun test`.
4. Open the pull request and link the issue it closes.

## Further reading

These pages are for maintainers and are not part of the published site.

- [Architecture](docs/architecture/index.md): the parts of the extension, its invariants and how a prompt flows.
- [Developer Guide](docs/contributing/developer-guide.md): code layout, conventions, tests, build and release.
- [Building the docs](docs/contributing/building-docs.md): preview, build and publish the documentation site.
