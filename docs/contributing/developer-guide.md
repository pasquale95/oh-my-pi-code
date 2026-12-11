# Developer guide

The rules for writing code in this repository. How to set up the repository is in [CONTRIBUTING.md](https://github.com/pasquale95/oh-my-pi-code/blob/main/CONTRIBUTING.md). What the extension does is in the other docs, starting from the [architecture](../architecture/index.md).

## Table of contents <!-- omit in toc -->

- [Stack](#stack)
- [Code layout](#code-layout)
- [Dependency flow](#dependency-flow)
- [Layer responsibilities](#layer-responsibilities)
- [Clean code](#clean-code)
- [Comments and documentation comments](#comments-and-documentation-comments)
- [Conventions](#conventions)
- [Adding a feature](#adding-a-feature)
- [Testing](#testing)
- [Linting and formatting](#linting-and-formatting)
- [Build, package and release](#build-package-and-release)
- [Changelog](#changelog)
- [Documentation](#documentation)

## Stack

The languages, tools and runtimes the extension is built with, and the traps that come with them.

- TypeScript in strict mode, with unchecked index access turned on: an indexed read may be `undefined`, so handle it.
- The chat view is React, bundled for the browser. The extension is bundled for the VS Code extension host, which runs Node.
- Bun is the development tool: package manager, script runner and test runner. It is not the runtime. Never use Bun APIs in shipped code.
- `bun.lock` is the only lockfile. Do not install with npm or create another lockfile.
- The `@oh-my-pi/*` packages are pinned to the supported `omp` release. Protocol types come from them, never from hand-written copies.

## Code layout

Source is organised by layer. Each folder is one layer with one job.

```text
src/
├── extension.ts   startup and wiring: trust gate, builds every part, registers commands
├── application/   owns the conversations: registry, tab layout, saved layout, and each CLI connection with its replacement across restarts
├── protocol/      pure data shared by both bundles: wire types, view messages, errors
├── ports/         interfaces a layer needs from another, owned by the consumer
├── rpc/           the only code that spawns the CLI or parses its bytes
├── session/       session logic and the authoritative state; no editor, no process
├── ide/           the only layer that imports vscode: adapters for the editor API
└── ui/            the React chat view and settings page, browser only
scripts/js/        layer check, manifest settings generator, package content check, tool-card renderer bundler
test/               shared test setup, fakes and fixtures
```

- A test sits next to the file it tests, with the `.test.ts` or `.test.tsx` suffix.
- Component code in the UI is grouped by feature area: transcript, composer, requests, ask, settings, shared components, app shell and state. Approval presentation belongs to the transcript; `theme/` holds styles only.
- In `ui/`, each component has a named folder for its component, styles and behavior tests when needed. Feature-local hooks and non-React helpers live in `hooks/` and `helpers/`, respectively. A popover control owns its trigger and popover content; its parent coordinates visibility when related controls must stay mutually exclusive.
- The UI root holds the entry points only: `main.tsx` (the chat view's VS Code bridge, startup handshake and React mount), `settings.tsx` (the same for the settings page), `styles.css` and `jest-dom-matchers.d.ts`. `ConversationView.tsx`, `ChatShell.tsx` and their tests sit at the root too, as the root components without their own styles or helpers.
- Each component's styles sit in a plain CSS file next to it. Global custom properties live in `theme/tokens.css`; a component sheet may still define or override properties scoped to its own selectors, and those stay there because moving them would change the cascade. Base layout and the scroll rules live in `theme/base.css`, and styles shared across areas in other `theme/` sheets. One entry stylesheet imports them all and is bundled into a single file. It imports the `theme/` sheets into the `base` cascade layer and the component sheets without a layer, so a component rule always beats a shared rule, whatever the import order or selector specificity. Import order only decides ties among shared sheets and among component sheets. Third-party styles, such as the codicons and the tool-card renderer, stay outside any layer too, so component sheets keep overriding them; putting component sheets in a layer would make them lose to every third-party rule.
- The VSIX ships only the built bundles, resources, the manifest, the translation catalogs and the README and license.

## Dependency flow

Dependencies point one way. `ports` is the seam that lets session logic reach the editor without importing it.

```mermaid
flowchart TD
    EXT[extension.ts] --> IDE[ide]
    EXT --> APP[application]
    APP --> SES
    APP --> RPC
    APP --> PORTS[ports]
    EXT --> SES[session]
    EXT --> RPC[rpc]
    IDE --> SES
    IDE --> APP
    IDE --> PORTS[ports]
    SES --> RPC
    SES --> PORTS
    RPC --> PORTS
    PORTS --> PROTO[protocol]
    IDE --> PROTO
    SES --> PROTO
    RPC --> PROTO
    UI[ui] --> PROTO
```

| Layer | May import | Must not import |
| --- | --- | --- |
| `protocol` | the `omp` type packages | any internal layer |
| `ports` | `protocol` | everything else, `vscode`, Node built-ins |
| `application` | `protocol`, `ports`, `rpc`, `session`, Node built-ins | `vscode`, `ide`, `ui` |
| `rpc` | `protocol`, `ports`, Node built-ins | `vscode`, `session`, `ide`, `ui` |
| `session` | `protocol`, `ports`, `rpc` | `vscode`, `ide`, `ui`, child processes |
| `ide` | `application`, `protocol`, `ports`, `session`, `vscode` | `rpc` internals, `ui` |
| `ui` | `protocol`, React | `vscode`, Node built-ins, every other layer |
| `extension.ts` | everything | — |

- `vscode` is importable in exactly two places: `ide/` and `extension.ts`. Everything else runs under `bun test` with no editor.
- A layer that needs a capability from another declares a port interface in `ports/`; the layer that has it implements it. A port name ends in `Port`, and a named class implementing one ends in `Adapter`.
- `bun run check-layers` fails the build on every rule above. A failing check is a design problem, not a script to adjust.

Example: session logic needs the active file.

```ts
// Good: the dependency is a port, visible in the constructor and fakeable in tests
export class SessionController {
  constructor(private readonly editor: EditorHostPort) {}
}

// Bad: a hidden dependency on the editor, untestable without VS Code
import * as vscode from "vscode";
const path = vscode.window.activeTextEditor?.document.fileName;
```

## Layer responsibilities

What each layer is allowed to do, so a rule always lives in one predictable place.

- **protocol**: types, wire string constants and pure type guards. No classes with behaviour, no I/O, no mutable state.
- **ports**: interfaces and the plain data they exchange. No implementations and no defaults.
- **rpc**: spawning, framing, chunk reassembly, the handshake, matching responses to commands. It knows the protocol but not what messages mean.
- **application**: owns the CLI connection, startup, replacement and recovery across restarts; no editor API.
- **session**: what messages mean, the state, answers to the CLI's requests, validation of the view's intents. It never decides tool policy.
- **ide**: adapters and interactions over the VS Code API. Session and connection decisions stay in their owners.
- **ui**: rendering, keyboard handling and user-facing text. It sends intents, never protocol messages, and keeps only ephemeral state.
- **extension.ts**: builds every part in dependency order, registers commands and owns cleanup. No framework, so the wiring reads top to bottom.

## Clean code

General habits that keep the code easy to read and change, whoever wrote it.

- Name things the way you would name your children: once, with care, and so they mean something.

  ```ts
  // Bad
  let d: number;
  const list = getAll();
  const r = await c.send(x);

  // Good
  let retryAttempt: number;
  const pendingApprovals = Array.from(this.#pendingApprovals.values());
  const sessionState = await this.client.send({ type: "get_state" });
  ```

- A boolean reads as a question: `isStreaming`, `isActiveTabAttachable`, `canSubmit`.
- One function, one job. If you need "and" to describe it, split it.
- Keep functions short, and prefer early returns over nested `if` blocks.
- No magic values. Give a timeout, a limit or a wire string a named constant.
- Take dependencies as constructor parameters typed by ports. No singletons, service locators or module-level mutable state outside the wiring.
- Do not add an interface with one implementation unless it is a port across layers, a factory for one product, or a setting for a value that never changes.
- Reuse what exists before you write it: look in `protocol/` and the layer you are in first.
- Delete dead code. Do not comment it out.
- File names are `kebab-case.ts`; React components are `PascalCase.tsx`. One main export per file.

## Comments and documentation comments

How to document code so a reader understands what it does without reading every line.

- Every exported function, class and method gets a JSDoc comment: one summary sentence, then `@param` for every parameter and `@returns` for a non-void result. Add `@throws` when it throws on purpose.
- Put `/**` on its own line, and start every content line, the summary included, with ` * `.
- Split a function body into blocks that each do one thing, and put a one/two-line comment above each block saying what it does.

  ```ts
  /**
   * Starts a new session and rebuilds the view for it.
   *
   * @param parentSession optional session to branch from
   * @returns false when the CLI reports the change as cancelled
   */
  async newSession(parentSession?: string): Promise<boolean> {
    // Ask the CLI for the new session; backing out is not a failure
    const result = await this.client.send({ type: "new_session", parentSession });
    if (result.cancelled) {
      return false;
    }

    // Drop what belonged to the session being left
    this.#cancelPendingAsk();
    this.#pendingQueue = [];
    this.#activeModeToggles.clear();

    // Re-read the state, because the CLI sends no update event for this command
    await this.#refreshSessionState();
    await this.#rehydrateTranscript();

    return true;
  }
  ```

- Keep comments short. Nobody reads a comment longer than the code it describes. However, JSDoc comments explaining what a function does must be exhaustive: they must explain in a simple way what the function does, and in this case more lines are allowed.
- Say what the code does, and why when that is not obvious. A comment recording why the obvious approach was rejected is the most valuable kind.
- No steps, issue numbers, dates, versions or "this used to" in comments. That history belongs in git.
- A lower layer does not talk about the layers above it. A transport does not mention the button that triggers it.

## Conventions

Rules that cut across layers, where getting it wrong is silent and costly.

- **Control flow.** Every `if` body and every `for`, `for...of` and `for...in` body uses braces, even a lone `return` or a one-line call. A `return` after other statements in the same block has a blank line before it; a `return` that is the block's only statement does not.

  ```ts
  // Required
  if (!session) {
    return;
  }

  // Forbidden
  if (!session) return;
  ```

- **Errors.** Errors are typed classes in `protocol/`. The class decides where the user sees the error, so a catch site never has to guess. Never let an unknown message throw.
- **Answer every request.** A path that drops a request from the CLI hangs the agent's turn. On failure, reply with an error or `cancelled`. This is the rule a well-meant `try`/`catch` breaks most often.
- **Fail closed on security, open on cosmetics.** An approval that cannot be matched is still shown. A card that cannot be placed is shown on its own.
- **Logging.** One output channel, passed down through the logger port, with a named child logger per component. No `console.log` outside the webview. Never log prompts, file content or credentials.
- **Cleanup.** Whoever creates a resource disposes it. Every subscription returns a disposable that is kept, never dropped.
- **Host and view.** The view sends intents, never protocol messages. A snapshot must be enough to rebuild the whole view; a field that only a delta carries is lost on reload.
- **Rendering.** Memoized feature roots subscribe only to the immutable host fields they use; the app shell owns layout and lifecycle rather than feature subscriptions. Keep stateful transcript work in feature-local hooks and grouping in pure helpers. Historical grouping stays independent of live text, and message rows receive only their own tool results, approvals and workers. Callbacks passed to memoized rows stay stable per entry, so tool and worker updates do not render unrelated rows. Live Markdown parses from a deferred value, so a slow parse skips stale text instead of blocking input. Transcript replacements invalidate live-row tracking; ordinary streaming updates and the completion handoff preserve row identity and disclosure state. File-icon manifest loading must still refresh cached surfaces.
- **Settings.** Agent-shaped settings belong to `omp`; never add a key that duplicates one. Extension settings are declared once in the settings registry, and the manifest is generated from it.
- **Concurrency.** Several UI requests and tool calls can be open at once; key them by id. Messages are handled in arrival order, so async work must not reorder transcript changes.
- **Localization.** User-facing text goes through one call shape, `import * as l10n from "@vscode/l10n"` and then `l10n.t("English text", ...args)`. The English text is the key, so changing it costs a retranslation; placeholders are `{0}`, `{1}`. The extractor reads literals only, which rules out a named import, a call through a variable or a member call, and it sees nothing outside `src/`. Never call `l10n.t` at module scope: imports evaluate before the entry point installs the bundle, so the text stays English; keep the English text in a constant and translate where it is used. Plurals spell out one literal per branch, `count === 1 ? l10n.t("1 question") : l10n.t("{0} questions", count)`. Log messages, text that comes from `omp`, model and tool names, setting keys and command ids stay English. Manifest text that VS Code shows, such as command titles, view names and setting descriptions, is a `%key%` placeholder in `package.json` translated by `package.nls.json`; setting descriptions are generated by the settings generator, the rest is written by hand. Run `bun run l10n:export` after adding or changing a string and commit the catalog it writes; CI fails when the catalog is stale. `bun run check-package` checks every translation catalog against its English original: a missing key warns, because the English text shows instead, while a translated text with a different set of placeholders fails.
- **omp internals.** When code depends on CLI behaviour that is not declared in its types, say so in a comment that names the behaviour. Do not cite line numbers; they go stale.
- **License headers.** Every TypeScript, TSX, CSS and script file opens with the SPDX identifier and the copyright line: `//` for TypeScript and scripts, a `/* */` block for CSS. The header goes after a shebang, never before it. Fixtures, generated output, vendored bundles, JSON, YAML, Markdown and assets carry no header.

## Adding a feature

Work from the inside out, so that every step compiles and can be tested before the next.

```mermaid
flowchart TD
    Q{Does omp already own it?} -->|yes| R["Render or forward it; do not reimplement"]
    Q -->|no| P[protocol: new shapes that cross a boundary]
    P --> S[session: the logic, the state, the reply]
    S --> M[protocol: intent and snapshot fields for the view]
    M --> U[ui: the control and its text]
    U --> K[package.json: command, keybinding or setting]
    K --> E[extension.ts: wire it, one code path for every entry point]
    E --> T[Tests per layer, then run it in VS Code]
    T --> D[Docs: update the topic that changed]
```

- **Needs the editor?** Add a method to a port, or a new port, implement it in `ide/` and wire it in `extension.ts`.
- **Needs a setting?** First check whether `omp` owns it. If not, add one entry to the settings registry and run `bun run gen-manifest-settings`.
- **Needs a CLI message that does not exist?** Open an issue upstream. Do not patch around it locally.
- **Tempted to decide for `omp`?** Auto-answering, inferring a mode or caching a policy is the one shape this codebase rejects.
- **A command and a button do the same thing?** Route both through one function. Never two implementations that drift.

## Testing

Tests are split into two tiers by what they can reach. The layering makes the split hold: code that cannot import `vscode` can always be tested without it.

```mermaid
flowchart LR
    T1["Tier 1: unit (*.test.ts)"] --> B1[plain bun test, no DOM, no editor]
    T2["Tier 2: components (*.test.tsx)"] --> B2[bun test with happy-dom preload]
    M[Manual] --> B3[Extension Development Host]
```

- `bun run test` runs both tiers, each in its own environment. The component tier runs even when the unit tier fails, and the command fails if either tier fails. Plain `bun test` does not set up the component tier correctly.
- Run one tier with `bun run test:component`, or one file with `bun test <path-to-test-file>`.
- Component tests need the happy-dom preload. Testing Library captures the document when it is first loaded, so setting up the DOM inside a test file is too late.
- Sanitizer tests use the shared jsdom setup in `test/`. Each file registers its globals while it runs and removes them afterwards, but the window itself stays open for the whole run: test files share the module cache, so DOMPurify stays bound to the first window it sees. happy-dom keeps event attributes on nested elements and drops wrappers such as `<table>`, so it cannot prove what DOMPurify removes.
- Use fakes for ports, not mocks of the VS Code API. Session logic is tested by driving it with fake CLI messages.
- Shared fakes and fixtures live in `test/fakes/` and `test/fixtures/`: the agent transport and its handshake driver, the recording logger, the base snapshots and session state, and the model builder. Reuse them before writing a local fake; a local one must earn its place by differing in what it records or replies, not by being a copy.
- A file's own helpers stay local when only that file uses them: a harness builder, a render wrapper or a frame lookup. Keep them above the tests that use them.
- A test name reads as a sentence about behaviour: `rejects pending commands when the CLI exits`, not `test3`.
- Split a test into arrange, act and assert blocks, each with a one-line comment.
- Assert what a caller observes: messages sent to the CLI, deltas emitted, what the view renders. Not private details.
- Cover the refusal paths: an unknown message, an ambiguous approval, a stale answer, a CLI that exits mid-command.
- For streaming changes, check that unchanged history and composer components do not render on text-only updates. Also exercise affected tool cards, approvals, workers, transcript replacement and scroll-follow behaviour. Profile the real browser surface with the same synthetic workload before and after; component tests do not measure input latency, native tool rendering or layout.
- When a change touches extension-host behaviour, also run it in VS Code: **Run Extension** in the debug view.

## Linting and formatting

The checks that keep code and docs consistent, and the commands that run them.

| Check | Command |
| --- | --- |
| Doc comments and code format | `bun run lint` |
| Types | `bun run typecheck` |
| Code format, fix | `bun run format` |
| Layer rules | `bun run check-layers` |
| Unused files, exports and dependencies | `bun run knip` |
| Unused CSS selectors | `bun run check-css` |
| Markdown | `bun run lint:md` |
| Generated settings are current | `bun run gen-manifest-settings`, then no diff in `package.json` or `package.nls.json` |

- `bun run lint` runs Prettier's check, then ESLint. Prettier formats the code and organizes imports with TypeScript's own algorithm, the one VS Code uses. It skips Markdown, which is checked by markdownlint with `.markdownlint.yaml`.
- The workspace settings make VS Code format with Prettier and apply ESLint fixes on save, with the repository's TypeScript, so a saved file passes the format part of `bun run lint`.
- Write a Markdown paragraph or list item as one line. Do not hard-wrap.
- Tag every code block with a language. Use `text` when there is none.
- knip reads `knip.jsonc`. A file or package that is used without an import, such as a build asset, is listed there with the reason.
- The unused-CSS check lists selectors for markup that the source does not spell out, such as markup from `omp`'s tool renderer or class names built at runtime, with the reason.
- ESLint checks that every function, class, method and constructor has a JSDoc comment with `@param` and `@returns`. A disable comment that no longer suppresses anything fails the check.
- ESLint also requires every function that returns a promise in `src/` to be `async`, so a failure always reaches the caller as a rejection, never as a synchronous throw. Test files are exempt.
- CI runs typecheck, lint, layer check, the unused-code and unused-CSS checks, both test tiers, the settings diff and the package check.

## Build, package and release

The extension host is built into one bundle and the webview into one script per page, sharing one stylesheet. All are packaged into one VSIX.

```mermaid
flowchart LR
    A[extension host code] -->|esbuild: Node, CommonJS| X[extension bundle]
    B[ui] -->|esbuild: browser, IIFE, one script per page| Y[webview bundle]
    O[omp tool-view renderer] -->|bundled from the pinned omp source| Y
    X --> V[VSIX]
    Y --> V
```

- `bun run build` builds every bundle once; `bun run watch` rebuilds on change.
- The tool-card renderer comes from the omp monorepo, installed as a GitHub dependency. Its tag must match the `@oh-my-pi/*` versions, and the build fails if they differ.
- `bun run package` creates the VSIX without walking dependencies, because everything is bundled. Packaging needs Node 22 or newer and npm on `PATH`: `vsce` runs the prepublish hook through npm, and that hook calls `bun run build`.
- `bun run check-package` checks that the VSIX contains only the allowed files. Run it after packaging.
- `bun run local:install` packages and installs the VSIX into your VS Code. Then reload the window.
- To release: move the `[Unreleased]` entries of the changelog into a new `## [x.y.z] - YYYY-MM-DD` section, leave an empty `[Unreleased]` on top, bump the version, merge to `main`, then push a tag named exactly like the version, for example `0.1.0`.
- The `Publish` workflow runs on that tag. It runs CI, fails if the tag differs from the `package.json` version, packages one VSIX and runs `check-package`. Separate jobs then attach that VSIX to the GitHub release and publish the same file to the Marketplace and to Open VSX, so a failed channel can be re-run alone with "Re-run failed jobs". The GitHub release takes its notes from the changelog section of the version and fails if that section is missing or empty.
- Both marketplaces use Trusted Publishing, so no token is stored. The Marketplace publisher `pasquale95` has a policy, and the Open VSX extension has a trusted publisher, that trust this repository's `publish.yml` in the `marketplace-publish` environment. That environment allows only tags to deploy.

## Changelog

`CHANGELOG.md` at the repository root lists what changed for users in each release. The Marketplace shows it on the extension's Changelog tab, so write it for people who use the extension.

- Every user-visible fix or feature adds one line under `## [Unreleased]` in the same pull request. Internal changes (refactors, tests, CI, dependency bumps with no visible effect) get no entry.
- Group entries under these headings, in this order, and add a heading only when it has entries: `### Breaking Changes`, `### Added`, `### Changed`, `### Fixed`, `### Removed`.
- One line per entry. Lead with what the user sees or can now do. The cause and the implementation go in the commit and the pull request.
- Link the issue at the end: `Fixed foo ([#123](https://github.com/pasquale95/oh-my-pi-code/issues/123))`. For an outside contribution, link the pull request and credit the author: `Added bar ([#456](https://github.com/pasquale95/oh-my-pi-code/pull/456) by [@user](https://github.com/user))`.
- Released sections are never edited.

## Documentation

When and how to change the documents in `docs/`.

- A doc describes the extension as it is now. Plans, open questions and follow-ups live in GitHub issues.
- Change a doc only when your change alters what it describes. Fix a stale statement in place, without revision notes.
- Explain the concept and the rule, not the implementation. Write "every request from the CLI gets exactly one answer", not the name of the method that sends it. No file, class or function names outside this guide, and only folder names here.
- Use diagrams for flows, states and structure, and tables for comparisons. Prefer them to long paragraphs.
- Give a new user topic its own file in the matching `docs/` folder and add it to the `nav` in `mkdocs.yml`. The `architecture/` and `contributing/` folders are for maintainers and stay out of the published site, so site pages never link into them.
- List every new slash command in the slash commands reference, in the section that matches its purpose.
- Link to another doc only when a concept cannot be understood without it, and point at the exact section.
- Give every doc a table of contents, and open every section with a short intro before any list, table or code block.
