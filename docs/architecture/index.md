# Architecture

The big picture of Oh My Pi Code: how its parts fit together, the rules it never breaks, and how a prompt travels from the chat view to the agent and back.

Oh My Pi Code is a VS Code extension that brings the [oh-my-pi](https://github.com/can1357/oh-my-pi) coding agent (`omp`) into the editor. It starts the `omp` CLI in the background, talks to it over a JSON protocol, and shows conversations in a sidebar chat view. Tabs contain one or more split panes, each with an independent conversation and CLI process. The agent, its tools, its models and its policies stay in the CLI.

## Table of contents <!-- omit in toc -->

- [The bridge principle](#the-bridge-principle)
- [Components](#components)
- [Invariants](#invariants)
- [How a prompt flows](#how-a-prompt-flows)
- [What the extension owns](#what-the-extension-owns)
- [Where to read next](#where-to-read-next)

## The bridge principle

The extension renders someone else's agent. It does not reimplement one.

```mermaid
flowchart LR
    U[User] <--> V[VS Code chat view]
    V <--> E[Extension: render and forward]
    E <--> C["omp CLI: agent, tools, models, policy"]
    E <--> ED[Editor: files, selection, diagnostics]
```

- Everything the user sees is either something the CLI sent or an answer the extension owes the CLI.
- When the CLI already has a feature (models, approvals, settings, slash commands, tool rendering), the extension uses the CLI's version instead of building its own.
- The extension adds only what an editor can do and a terminal cannot: a docked chat view, editor context, clickable files, editor tools and live buffers.
- So the extension works with any model `omp` supports, and new agent features need no extension change when the CLI exposes them.

## Components

The extension spans three processes. Each one runs in a different environment and has its own job.

```mermaid
flowchart TB
    subgraph EH["Extension host (Node)"]
        ROOT[Startup and wiring]
        LAY[Layout and conversation registry]
        APP[Connection lifecycle]
        ADP[Editor adapters]
        SES[Session logic and state]
        RPC[CLI transport]
    end
    subgraph WV["Webview (browser page)"]
        UI[Chat view in React]
        SP[Settings page in React]
    end
    OMP["omp CLI child process"]
    VS[VS Code editor API]

    ROOT --> LAY
    LAY --> ADP
    LAY --> APP
    LAY --> SES
    APP --> SES
    APP --> RPC
    ADP --> APP
    ADP --> SES
    SES --> RPC
    ADP <--> VS
    RPC <-->|JSON lines over stdio| OMP
    SES <-->|snapshots, deltas, intents| UI
    ADP <-->|settings list, changes| SP
```

| Component | Responsibility |
| --- | --- |
| Startup and wiring | Waits for workspace trust, builds the window-level parts, registers commands and the chat view, cleans up on exit |
| Layout and conversation registry | Owns tabs, pane trees, divider ratios and focus. Creates and closes conversations and routes commands and messages to the right pane |
| Connection lifecycle | Starts, replaces and disposes the CLI connection of one conversation, preserving recovery state across restarts |
| Editor adapters | The only code that talks to the VS Code API: files, selection, diagnostics, settings, the webview host, finding the CLI |
| Session logic and state | Interprets what the CLI sends, holds the authoritative state of one conversation, answers the CLI's requests, turns user intents into commands |
| CLI transport | Starts the CLI process, frames and unframes messages, matches responses to commands |
| Chat view | Renders tabs, split panes and conversation state. Sends user intents and previews divider drags; the host owns the saved result |
| Settings page | Renders the extension's settings in an editor tab and sends requested changes; the host checks and stores them |
| omp CLI | One process per conversation. Runs the agent, its tools and its policies, and stores the sessions |

Each conversation has its own connection, session state, working folder and notifications, while the layout and window-level parts are shared. [Conversations and layout](conversations.md#conversation-and-layout) explains the boundary. The code layout is in the [Developer Guide](../contributing/developer-guide.md#code-layout).

## Invariants

These rules hold for every feature. A change that breaks one is a design change, not an implementation detail.

1. **The CLI decides policy; the extension only renders and forwards.** It never auto-answers an approval, never infers a mode and never mirrors `omp` settings.
2. **Every blocking request from the CLI gets exactly one answer.** The CLI blocks its turn until it does, so a lost request is a hung agent. Failures answer with an error or a cancellation, never with silence.
3. **The extension host is the single source of truth.** The chat view can be destroyed at any time, and rebuilds itself from the layout and one complete snapshot per conversation.
4. **Only the editor adapters and the startup code touch the VS Code API.** Everything else runs and is tested without an editor.
5. **Nothing starts in an untrusted workspace.** The agent can run shell commands, so it waits for the user to trust the workspace.
6. **Unknown input never crashes a session.** A message the extension does not recognise is logged and ignored.
7. **Conversations never touch each other.** A message, a request, a folder or a notification belongs to exactly one conversation, and every message between host and view names it.

## How a prompt flows

A prompt goes from the chat view through the host to the CLI of its conversation. Streamed events come back, and the host turns them into state changes for that conversation's view.

```mermaid
sequenceDiagram
    participant U as User
    participant W as Chat view
    participant H as Extension host
    participant C as omp CLI
    participant V as Editor

    U->>W: types a prompt, presses Enter
    W->>H: prompt intent (text, images, references)
    H->>C: prompt
    C-->>H: turn started
    H-->>W: streaming on
    loop while the agent works
        C-->>H: message text and thinking, streamed
        H-->>W: streaming message delta
        C-->>H: tool started / updated / ended
        H-->>W: tool card delta
        opt the CLI needs the user
            C->>H: approval or question
            H-->>W: pending request
            U->>W: answers
            W->>H: answer intent
            H->>C: answer
        end
        opt the agent uses the editor
            C->>H: editor tool call or vscode:// read
            H->>V: open, read selection or diagnostics, read buffer
            H->>C: result
        end
    end
    C-->>H: turn ended
    H-->>W: streaming off, next queued prompt sent
```

- **Isolation:** every message in both directions carries the id of its conversation, so other tabs are never touched.
- **Queueing:** a prompt typed while a turn runs waits in a queue and is sent when the turn ends. Steering stops the running turn and sends that prompt at once, except in a loop or a goal, where it joins the turn. A loop that waits for a prompt or is paused would take a queued prompt as its own, so the queue waits until the user sends a prompt or ends the loop. A builtin omp command skips both: it goes to the CLI at once and runs next to the turn.
- **Ordering:** the order of events is not fixed. An approval request can arrive before the tool shows as started, so every handler works whatever the order.

## What the extension owns

The line between the extension and the CLI decides where every new feature goes.

| Concern | Owner |
| --- | --- |
| Agent loop, tools, models, sign-in, sessions on disk | omp CLI |
| Approval policy, agent settings, slash commands | omp CLI |
| Tool card rendering | omp's own renderers, used inside the chat view |
| Finding and starting the CLI, restarting it | Extension |
| Tabs, pane trees, divider ratios and conversation focus | Extension |
| Chat view, composer, keyboard shortcuts | Extension |
| Editor tools, live buffers, clickable files, editor context | Extension |
| Editor-shaped settings (CLI path, transcript display, mentions) | Extension |

## Where to read next

Each topic has its own page; the site navigation is the full map. User-facing behaviour is described in the guides and the reference, not here.

| Page | Read it for |
| --- | --- |
| [CLI connection](cli-connection.md) | Finding and starting the CLI, the protocol, the connection lifecycle, failures |
| [Sessions and sync](sessions.md) | Session ownership, listing, snapshots and deltas, transcript restore, branching, compaction |
| [Conversations and layout](conversations.md) | The isolation unit, the layout, focus, saving and restoring |
| [Chat view](chat-view.md) | The webview: rendering from snapshots, intents, layout and shortcut ownership |
| [Approvals and questions](approvals-and-questions.md) | How requests that need the user are matched, answered and cancelled |
| [Editor integration](editor-integration.md) | Editor tools, live buffers, prompt context, file links |
| [Container mode](container-mode.md) | Launching omp in a container, the state split, the host broker and its token |
| [Security](security.md) | Trust, webview isolation, sanitizing, link handling |
| [Localization](localization.md) | Display language and adding a language |
| [Settings](../reference/settings.md) | Who owns which setting |
| [Developer Guide](../contributing/developer-guide.md) | Code layout, conventions, tests, release |
