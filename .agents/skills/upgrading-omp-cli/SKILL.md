---
name: upgrading-omp-cli
description: Use when asked to upgrade, update or bump the omp CLI (oh-my-pi, the `@oh-my-pi/*` packages) that this extension targets, or to check a newer omp release for breaking changes.
---

# Upgrading omp

The extension targets exactly one omp release. That release is pinned in several places, and one of them (the recommended CLI version) does not update itself. An upgrade is done when every pin names the new release, the omp code still bundles for Node, and the extension still speaks the CLI's protocol.

## Contents

- [Where omp is pinned](#where-omp-is-pinned)
- [Steps](#steps)
- [Bundling omp code for Node](#bundling-omp-code-for-node)

## Where omp is pinned

Dependabot ignores `omp` and `@oh-my-pi/*` on purpose, so nothing moves these pins except this procedure. Every row must name the same release when you finish.

| Pin | Where | Notes |
| --- | --- | --- |
| npm packages | `package.json` `devDependencies`: every `@oh-my-pi/*` entry | Exact versions, no `^`. |
| Lockfile | `bun.lock` | CI installs with `--frozen-lockfile`, so the lockfile is part of the change. |
| Recommended CLI | `RECOMMENDED_CLI_VERSION` in `src/ports/cli.ts` | Set it to the new release: the extension is typed and tested against that release only, and warns users on an older omp. |
| Test fixtures | fake `omp --version` output and `version:` fields in `src/**/*.test.ts` | Found by the version search in step 7. |
| Docs | "omp X or later" in `README.md`, `CONTRIBUTING.md`, `docs/getting-started/installation.md`, `docs/reference/troubleshooting.md` | Found by the version search in step 7. |

## Steps

Two gates stop the work for the user: step 3 always, step 6 when the source diff shows a breaking change the changelog missed.

1. **Find the versions.** The current one is the `@oh-my-pi/pi-coding-agent` version in `package.json`. Use the target the user names. With no target, take the latest published release: `npm view @oh-my-pi/pi-coding-agent version`.
2. **Read the changelog range.** Read every release section after the current version, up to and including the target, from `https://raw.githubusercontent.com/can1357/oh-my-pi/v<target>/packages/<pkg>/CHANGELOG.md` for `coding-agent`, `wire`, `agent` and `utils`. Sort each entry into one of three bins:
   - **Breaking**: it changes something the extension consumes, whatever heading omp filed it under. The surface is: RPC frames, commands and responses in `--mode rpc-ui` (`rpc-types`, `rpc-frame`, `rpc-wire.generated`, `pi-wire`); `extension_ui_request` dialogs, approvals and the HTML-form `ask` tool; the CLI flags built in `src/rpc/rpc-args.ts`; `omp --version` output; session, transcript and message shapes; the slash commands the extension sends; the prebuilt `dist/tool-views.js` of `pi-coding-agent`, which the build copies; any module path the extension imports (`rg -o --no-filename 'from "@oh-my-pi/[^"]+"' src | sort -u`).
   - **Opportunity**: a new RPC capability the extension could surface, such as a new command, frame field or dialog kind.
   - **Ignore**: TUI, settings, providers, models, tools and fixes that never cross the RPC boundary. omp's `### Breaking Changes` entries are mostly this bin: they break terminal users, not the extension.
3. **Report and wait.** Show the user a table with one row per Breaking and Opportunity entry: the omp version, the entry, the extension code it touches, and a proposed fix. For each breaking change, ask how to handle it: some fixes are product decisions, such as dropping a feature or adding UI. Opportunities are suggestions, so implement one only when the user picks it. With no breaking changes, say so and ask for a go. Edit nothing before the answer.
4. **Snapshot the old source.** Copy the source of the packages the extension imports, so step 6 can diff it: `rm -rf /tmp/omp-old && mkdir /tmp/omp-old && for p in pi-coding-agent pi-wire pi-agent-core pi-utils; do cp -R node_modules/@oh-my-pi/$p/src /tmp/omp-old/$p; done`.
5. **Move the pins and install.** Change every `@oh-my-pi/*` version in `package.json`. Run `bun install`.
6. **Diff what the extension uses.** For each package, run `git diff --no-index --stat /tmp/omp-old/<p> node_modules/@oh-my-pi/<p>/src`, then read the full diff of the imported modules and of `modes/rpc/`. A breaking change that step 2 missed goes back to the user as in step 3. Then run `bun run typecheck` and fix the code for the changes the user approved.
7. **Move the other pins.** Set `RECOMMENDED_CLI_VERSION` to the new release. Search for the old version with `rg -l -F '<old>' -g '!bun.lock' -g '!CHANGELOG.md'` and update each hit that means the omp release (test fixtures, docs). Leave other packages that happen to share the version number alone. Update docs only where the upgrade changed what they describe.
8. **Changelog.** Add a line under `## [Unreleased]` in `CHANGELOG.md` for each change from step 3 that users can see. The version bump alone gets no entry, as in earlier upgrades.
9. **Verify.** Run the checks listed in `AGENTS.md` (Workflow): typecheck, lint, check-layers, knip, check-css, test, then `bun run build`, which bundles the omp code for Node, fails on any `Bun` global left in the bundle, and copies the published `tool-views.js`. Run `bun run lint:md` and `bun run docs:build` when docs changed. Last, ask the user to test in VS Code, with their own `omp` updated to the new release (`omp update --stable`), because an older local CLI only gets a warning and hides real incompatibilities.

## Bundling omp code for Node

The extension imports some omp source files directly and bundles them with esbuild for VS Code's Node extension host. Nothing is patched: omp keeps these modules free of Bun-only imports, and a `Bun` global that omp leaves in them is replaced at bundle time in `esbuild.mjs` (a `define` plus a Node export in `scripts/js/node-shims.mjs`).

When `bun run build` fails after an upgrade:

- **A new `Bun` global**: the build names it. Map it to a Node equivalent the same way.
- **A Bun-only, native or terminal-UI import**: a module the extension imports now reaches such code. Open an upstream PR that narrows the import, as omp did for `tiny/text` and `html-form/data`. Do not patch it locally.
