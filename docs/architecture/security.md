# Security

The protections the extension relies on: when the agent may start, how the chat view is isolated, what content it renders, and which links it opens. The extension bridges to an agent that can run shell commands and edit files, so every rule here keeps that power behind decisions the user made.

## Table of contents <!-- omit in toc -->

- [Trust boundaries](#trust-boundaries)
- [Workspace trust](#workspace-trust)
- [Webview isolation](#webview-isolation)
- [Intents, not commands](#intents-not-commands)
- [Rendering untrusted content](#rendering-untrusted-content)
- [Links](#links)
- [Reads for the agent](#reads-for-the-agent)
- [GitHub access](#github-access)
- [Policy, logs and secrets](#policy-logs-and-secrets)

## Trust boundaries

The extension spans three processes. Each trusts the next one only as far as the boundary between them allows.

```mermaid
flowchart LR
    subgraph W["Webview (sandboxed browser page)"]
        UI[Chat view]
    end
    subgraph H["Extension host (Node, editor API)"]
        EXT[Extension]
    end
    subgraph C["omp CLI (child process)"]
        AG[Agent, tools, policy]
    end
    UI -->|intents only| EXT
    EXT -->|state snapshots and deltas| UI
    EXT <-->|JSON lines over stdio| AG
    EXT -->|editor API| VS[Editor]
    EXT -->|issue list requests with a GitHub token| GH[api.github.com]
```

| Part | Trust |
| --- | --- |
| Webview | Renders and reports what the user did. No editor API, no Node, and a content security policy limits it to the extension's own resources |
| Extension host | Owns all state. The only part that talks to the editor and the CLI, and the only one that calls GitHub (for the `#` palette) |
| CLI | Runs the agent and its tools and decides tool policy. The extension never runs agent tools itself |

## Workspace trust

An agent that can run shell commands must never start in a workspace the user has not trusted.

```mermaid
stateDiagram-v2
    [*] --> Restricted: workspace not trusted
    [*] --> Active: workspace trusted
    Restricted --> Active: user grants trust
    Restricted: chat view shows a hint, no CLI is started
    Active: CLI located and started
```

- In an untrusted workspace the extension starts nothing. The chat view shows a short notice, and a command opens the editor's trust settings.
- When the user grants trust, the extension activates normally without a reload.
- The extension caches nothing about trust. The editor's own trust state is the only source.

## Webview isolation

The chat view and the settings page rely on the editor's webview sandbox plus a content security policy on one shared HTML shell, so a page can reach nothing but its own bundle.

| Protection | How it is enforced |
| --- | --- |
| Separate page with no editor API and no Node | The editor's webview sandbox |
| Local files limited to the extension's built webview assets | The webview's allowed local roots |
| Markdown cannot invoke editor commands | Command links are disabled |
| Scripts | Only this load's nonce, so an injected script cannot run |
| Styles and fonts | The webview's own resources, plus inline styles for the page's own components |
| Images | Embedded and bundled only; a remote image becomes a link instead of a request |
| Network requests | Only to the webview's own resources (the icon manifest) |

- The page's scripts are the extension's bundle and omp's tool-card renderer, bundled from its source. That renderer injects its own styles and uses neither `eval` nor dynamic code, which is why the policy grants nonce-bound scripts and inline styles.
- Settings handed to the page at load time are serialized so no value can close the script that carries them.
- The policy is a second layer under the [sanitizer](#rendering-untrusted-content): a reply that slips an external source past the renderer still has no permission to load it.

## Intents, not commands

The webview never speaks the CLI's protocol and never calls editor commands directly. It only sends intents, and the host validates each one.

| Rule | Effect |
| --- | --- |
| Intents such as "send this prompt" or "open this file" | The host turns each into protocol messages or editor calls |
| A fixed allowlist of host actions, such as opening settings or the logs | The view sends an action name, never a raw editor command id |
| The view owns no authoritative state | A reloaded or compromised view cannot change what the host believes the session is (see [Snapshots and deltas](sessions.md#snapshots-and-deltas)) |
| Answers are checked against the request they claim to answer | A stale, repeated or invalid reply is dropped |
| A dropped file carries a name and content | The host picks the folder, keeps only the last part of the name, checks the size again and never replaces a file |
| A code-color request names a theme | The host reads only the file of an installed theme with that name |
| The settings page names a setting and a value | The host stores it only for a declared extension setting whose value fits its type and choices, so the page cannot write other configuration |

## Rendering untrusted content

Everything the agent writes is untrusted input to the page.

```mermaid
flowchart LR
    M[Agent markdown] --> P[Markdown to HTML]
    P --> HL[Code highlighting]
    HL --> S[Sanitize HTML]
    S --> D[Insert into the page]
```

- Markdown is converted with `omp`'s own renderer, which does not sanitize, so the HTML always goes through a sanitizer before it reaches the page.
- Highlighting runs before sanitization, so highlighted spans are cleaned like everything else. Token colors reach the page as classes styled by a generated stylesheet, never as inline styles, and only plain hex colors and the page's own color variables become CSS.
- Link targets are encoded and attribute values escaped when the HTML is built, before the sanitizer runs.
- Images render only when embedded in the page. An image pointing at a local file or the web becomes a link, in transcript markdown and in tool output alike, and markup that would fetch on its own (media elements, stylesheets, inline styles, source sets) is removed. A linked image keeps its outer link and shows its description.
- Tool output is rendered by `omp`'s tool renderers, which receive data as properties, not HTML strings.
- Mermaid diagrams render locally in a locked configuration and are inserted as sanitized SVG images, so diagram styles and links cannot affect the page.
- Math is typeset after sanitizing. The sanitizer sees only a placeholder holding the escaped formula; each result is then sanitized again with a MathML-only policy, and links, classes, styles and images are refused. MathML written by the agent in its markdown is still removed.

## Links

Links in the transcript are handled by kind. Only local file paths are opened by the extension itself.

```mermaid
flowchart TD
    L[Click on a link] --> A{Starts with #?}
    A -->|yes| PA[Stays in the page]
    A -->|no| B{Control characters?}
    B -->|yes| X[Blocked]
    B -->|no| C{Has a scheme or starts with //?}
    C -->|yes| D{http or https?}
    D -->|yes| V["Editor's native handling: trusted-domain check, confirmation"]
    D -->|no| X
    C -->|no| F[Local path: open in the editor]
```

- **Page anchors** stay inside the webview.
- **`http` and `https`**, including bare URLs, use the editor's native link handling, which applies its trusted-domain settings and asks for confirmation when they require it.
- **Local file paths** are decoded and opened in the editor, optionally at a line (see [File links in the transcript](editor-integration.md#file-links-in-the-transcript)).
- **Every other scheme** is blocked, including `command:`, `file:`, `javascript:` and `vscode:`, and so is any malformed URL. A malformed URL never falls back to being treated as a file path.
- URL-opening requests from the CLI are ignored: the extension launches no browser or other URI handler for them.

## Reads for the agent

The extension adds one capability the agent cannot otherwise get from the editor: the live text of a file, including unsaved edits. That capability must not widen what the agent can reach.

- The read-only `vscode://` scheme serves files inside the folders open in the window, and nothing else. All open folders count, so a multi-folder window keeps working.
- Containment is checked on the resolved, symlink-free destination, before the document is opened. A target outside every folder gets an error and is never opened, so no language server is woken for it.
- What the agent may read outside those folders is its own decision, made by its tools and policy. The extension neither grants nor removes that access, and never falls back to another route when the scheme refuses.

## GitHub access

The `#` palette lists open issues and pull requests of the workspace's GitHub repository. This is the only time the extension uses a credential or calls a service outside the editor and the CLI.

- The extension asks the editor for its GitHub session with the `repo` scope, which GitHub needs to list issues of private repositories. That scope also grants write access; the extension only reads open issues and pull requests.
- No sign-in dialog opens. The editor adds an entry to its Accounts menu, and access starts only when the user accepts it there.
- The host sends the token only to `api.github.com`, in the authorization header. Request URLs are always built by the host, never taken from a response.
- The token is never logged, stored by the extension, or passed to the webview or the CLI. The webview receives only issue numbers, titles and kinds.

## Policy, logs and secrets

The extension never weakens the user's tool policy, and it keeps nothing secret in its logs.

- It passes no approval-mode flag, never auto-answers, and shows every approval it cannot match to a tool instead of dropping it (see [Who decides](approvals-and-questions.md#who-decides)).
- The extension has one output channel and sends nothing from it anywhere. The CLI's standard error is copied there as is, because users paste it into bug reports, so anything the CLI prints there shows up.
- Protocol messages can hold prompts, file content and tool output, so they are never logged. Only a short excerpt of a malformed line is.
- The extension stores no credentials and provides no provider sign-in. Sign-in, API keys and tokens are configured through `omp`. The only credential it uses is the editor's GitHub session (see [GitHub access](#github-access)).
