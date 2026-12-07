---
name: upgrading-omp-cli
description: Use when asked to upgrade, update or bump the omp CLI (oh-my-pi, the `@oh-my-pi/*` packages) that this extension targets, or to check a newer omp release for breaking changes.
---

# Upgrading omp

The extension targets exactly one omp release. That release is pinned in several places, and two of them (the patch files and the recommended CLI version) do not update themselves. An upgrade is done when every pin names the new release, the patches apply, and the extension still speaks the CLI's protocol.

## Contents

- [Where omp is pinned](#where-omp-is-pinned)
- [Steps](#steps)
- [The patches](#the-patches)

## Where omp is pinned

Dependabot ignores `omp` and `@oh-my-pi/*` on purpose, so nothing moves these pins except this procedure. Every row must name the same release when you finish.

| Pin | Where | Notes |
| --- | --- | --- |
| npm packages | `package.json` `devDependencies`: every `@oh-my-pi/*` entry | Exact versions, no `^`. |
| omp source tag | `package.json` `devDependencies.omp` (`github:can1357/oh-my-pi#vX.Y.Z`) | The build bundles the tool-card renderer from this checkout and fails with `omp source is X but @oh-my-pi/pi-coding-agent is Y` when the two differ. |
| Patches | `package.json` `patchedDependencies` keys and paths, and the file names in `patches/` | See [The patches](#the-patches). |
| Lockfile | `bun.lock` | CI installs with `--frozen-lockfile`, so the lockfile is part of the change. |
| Recommended CLI | `RECOMMENDED_CLI_VERSION` in `src/ports/cli.ts` | Set it to the new release: the extension is typed and tested against that release only, and warns users on an older omp. |
| Test fixtures | fake `omp --version` output and `version:` fields in `src/**/*.test.ts` | Found by the version search in step 7. |
| Docs | "omp X or later" in `README.md`, `CONTRIBUTING.md`, `docs/getting-started/installation.md`, `docs/reference/troubleshooting.md` | Found by the version search in step 7. |

## Steps

Two gates stop the work for the user: step 3 always, step 6 when the source diff shows a breaking change the changelog missed.

1. **Find the versions.** The current one is the `@oh-my-pi/pi-coding-agent` version in `package.json`. Use the target the user names. With no target, take the latest published release: `npm view @oh-my-pi/pi-coding-agent version`.
2. **Read the changelog range.** Read every release section after the current version, up to and including the target, from `https://raw.githubusercontent.com/can1357/oh-my-pi/v<target>/packages/<pkg>/CHANGELOG.md` for `coding-agent`, `wire`, `agent`, `utils` and `collab-web`. Sort each entry into one of three bins:
   - **Breaking**: it changes something the extension consumes, whatever heading omp filed it under. The surface is: RPC frames, commands and responses in `--mode rpc-ui` (`rpc-types`, `rpc-frame`, `rpc-wire.generated`, `pi-wire`); `extension_ui_request` dialogs, approvals and the HTML-form `ask` tool; the CLI flags built in `src/rpc/rpc-args.ts`; `omp --version` output; session, transcript and message shapes; the slash commands the extension sends; the `collab-web` tool-render module; any module path the extension imports (`rg -o --no-filename 'from "@oh-my-pi/[^"]+"' src | sort -u`).
   - **Opportunity**: a new RPC capability the extension could surface, such as a new command, frame field or dialog kind.
   - **Ignore**: TUI, settings, providers, models, tools and fixes that never cross the RPC boundary. omp's `### Breaking Changes` entries are mostly this bin: they break terminal users, not the extension.
3. **Report and wait.** Show the user a table with one row per Breaking and Opportunity entry: the omp version, the entry, the extension code it touches, and a proposed fix. For each breaking change, ask how to handle it: some fixes are product decisions, such as dropping a feature or adding UI. Opportunities are suggestions, so implement one only when the user picks it. With no breaking changes, say so and ask for a go. Edit nothing before the answer.
4. **Snapshot the old source.** Copy the source of the packages the extension imports and of the tool-card renderer, so step 6 can diff it: `rm -rf /tmp/omp-old && mkdir /tmp/omp-old && for p in pi-coding-agent pi-wire pi-agent-core pi-utils; do cp -R node_modules/@oh-my-pi/$p/src /tmp/omp-old/$p; done && cp -R node_modules/omp/packages/collab-web/src/tool-render /tmp/omp-old/tool-render`.
5. **Move the pins and install.** Change every `@oh-my-pi/*` version and the `omp` tag in `package.json`. Rename each patch with `git mv` to the new version and update its `patchedDependencies` key and path. Run `bun install`. If a patch does not apply, rebuild it as described in [The patches](#the-patches).
6. **Diff what the extension uses.** For each package, run `git diff --no-index --stat /tmp/omp-old/<p> node_modules/@oh-my-pi/<p>/src`, then read the full diff of the imported modules and of `modes/rpc/`. Read the full renderer diff too: `git diff --no-index /tmp/omp-old/tool-render node_modules/omp/packages/collab-web/src/tool-render`. Both trees carry the patches, so patch hunks do not show up as changes. A breaking change that step 2 missed goes back to the user as in step 3. Then run `bun run typecheck` and fix the code for the changes the user approved.
7. **Move the other pins.** Set `RECOMMENDED_CLI_VERSION` to the new release. Search for the old version with `rg -l -F '<old>' -g '!bun.lock' -g '!CHANGELOG.md'` and update each hit that means the omp release (test fixtures, docs). Leave other packages that happen to share the version number alone. Update docs only where the upgrade changed what they describe.
8. **Changelog.** Add a line under `## [Unreleased]` in `CHANGELOG.md` for each change from step 3 that users can see. The version bump alone gets no entry, as in earlier upgrades.
9. **Verify.** Run the checks listed in `AGENTS.md` (Workflow): typecheck, lint, check-layers, knip, check-css, test, then `bun run build`, which runs the omp source and npm version check and bundles the patched code. Run `bun run lint:md` and `bun run docs:build` when docs changed. Last, ask the user to test in VS Code, with their own `omp` updated to the new release (`omp update --stable`), because an older local CLI only gets a warning and hides real incompatibilities.

## The patches

The extension imports some omp source files directly and bundles them with esbuild. The patches edit those files so the bundle stays free of Bun-only and terminal-UI code, with one minimal hunk per import. Read the current `patches/*.patch` files for the exact cases. Patches only make omp code bundle: if the extension needs a CLI message that does not exist, that is an upstream issue.

On each upgrade, decide for each patch:

- **Applies as is**: `bun install` succeeds. Keep the renamed file.
- **Fails to apply**: the patched file changed upstream. Run `bun patch @oh-my-pi/<pkg>@<new>`, make the same change again by hand in `node_modules/@oh-my-pi/<pkg>/src/...`, then run `bun patch --commit node_modules/@oh-my-pi/<pkg>`. Bun writes the file in `patches/` and the `patchedDependencies` entry.
- **May be unnecessary**: upstream may have fixed the import itself. Remove the patch file and its `patchedDependencies` entry, reinstall, and run `bun run build` and `bun run test`. Keep the removal only if both pass.
- **New file needs patching**: the build fails because a newly imported omp file pulls in native, TUI or Bun-only code. Patch that import the same way, with a minimal hunk.

After `bun patch --commit`, check the patch for a `.bun-tag-*` hunk and delete it. It is install residue, not a change.
