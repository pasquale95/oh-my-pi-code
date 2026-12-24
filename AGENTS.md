# Agent guide

How to work in this repository. How to write the code is in the [Developer Guide](docs/contributing/developer-guide.md). What the extension does is in [`docs/`](docs/), which is also the source of the MkDocs site.

## Project

- A VS Code extension that brings the `omp` (oh-my-pi) coding-agent CLI into the editor: a sidebar chat view, editor context, approvals and questions.
- TypeScript, React for the webview, esbuild, Bun for development and tests. The shipped extension runs in VS Code's Node extension host.
- The extension is a bridge. The agent, its tools, models, sessions and approval policy live in the CLI; the extension renders and forwards.
- Nothing is released yet. Replace old shapes instead of keeping them for compatibility.

## Invariants

These rules are non-negotiable. Ask before writing anything that bends one of them.

- The CLI decides policy. Never auto-answer an approval or question, infer a mode, or mirror `omp` settings.
- Every blocking request from the CLI gets exactly one answer. Failure paths reply with an error or `cancelled`, never with silence.
- The extension host is the single source of truth. The webview renders snapshots and deltas and sends intents, never protocol messages.
- Only `src/ide/` and `src/extension.ts` import `vscode`. Every cross-layer dependency goes through a port in `src/ports/`.
- Nothing starts in an untrusted workspace.
- Unknown CLI messages are logged and ignored, never thrown.

## Where things are

- [`docs/`](docs/) is the source of the MkDocs site: getting started, guides, slash commands and reference for people who use the extension. [Architecture](docs/architecture/index.md) and [`docs/contributing/`](docs/contributing/) are for maintainers and are excluded from the site. `mkdocs.yml` holds the navigation.
- The [Developer Guide](docs/contributing/developer-guide.md) holds code layout, layering, conventions, tests and build.
- [`README.md`](README.md) says why the extension exists and how to install it. It is also the Marketplace page. [`CONTRIBUTING.md`](CONTRIBUTING.md) says how to set up the repository and make a change.
- Work is planned as GitHub issues, never as files in this repository.

## Workflow

- Read the issue and the code it touches before you change anything.
- Keep a change focused on its issue. Leave unrelated code alone.
- Run the narrowest tests first, then `bun run typecheck`, `bun run lint`, `bun run check-layers`, `bun run knip`, `bun run check-css` and `bun run test`. Run `bun run lint:md` and `bun run docs:build` when you touch docs.
- If you change settings in the registry, run `bun run gen-manifest-settings` and keep `package.json` and `package.nls.json` in sync.
- If you add, change or move a translated text, run `bun run l10n:export` instead of editing `l10n/bundle.l10n.json` by hand, and commit the result.
- If your change is visible to users (a fix, a feature, a changed or removed behaviour), add one line under `## [Unreleased]` in [`CHANGELOG.md`](CHANGELOG.md). The rules are in the Developer Guide under [Changelog](docs/contributing/developer-guide.md#changelog).
- If you change extension-host behaviour, ask the user to check in VSCode and propose to do the test by yourself, don't do it automatically.
- Do not commit, push or open a PR unless the user asks.
- Do not unstage files. The user reviews through the stage.

## Code

- Follow the [Developer Guide](docs/contributing/developer-guide.md). Reuse what exists before you write something new.
- Give every function, class, method and constructor a JSDoc comment with `@param` and `@returns`.
- Split a function body into blocks that each do one thing, with a one-line comment above each.
- Comments say what the code does and why. No steps, issue numbers, dates, versions or "this used to" in comments.
- Every `if` and `for` body uses braces.

## Documentation

- A doc describes what the extension does now. It is not a diary.
- Update a doc only when your change alters what that doc describes.
- Fix a wrong statement in place. Do not append "this used to say".
- Explain concepts and rules, not the current implementation. No file, class, function or line references outside the Developer Guide, and only folders there. No counts or lists of every value: they go stale with each change.
- No steps, issue numbers, dates or "next steps" in docs or code comments.
- Plans, open questions and follow-ups go into GitHub issues.
- When opening a GitHub issue, apply all necessary tags. They are used to group issues.
- A user topic gets its own file in the matching `docs/` folder and an entry in the `nav` of `mkdocs.yml`; every slash command is listed in the slash commands reference. How and why something works goes in an architecture page, which site pages never link to.
- Where a guide shows a feature in action, leave a `<!-- RECORDING: name.mp4 | what to record -->` marker until the recording exists.
- Link to another doc only when a concept cannot be understood without it, and link the exact section.
- Every doc has a table of contents (the site strips it and renders its own), and every section opens with a short intro before any list, table or code block.
- Docs are for humans: use mermaid diagrams for flows, states and structure, and tables for comparisons, instead of long paragraphs.
- Keep paragraphs on one line and code blocks tagged with a language.

## Security

- Never log or commit secrets, tokens, API keys, prompts or file contents.
- Never weaken workspace trust, the webview content security policy, markdown sanitization or link filtering to make something work.
- Never pass an approval-mode flag to the CLI or answer on the user's behalf.
