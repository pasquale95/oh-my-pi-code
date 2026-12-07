# CLI connection

How the extension finds the `omp` CLI, starts it, talks to it, and recovers when it fails. The agent itself always runs inside the CLI; this page is about the pipe between the two.

For what the user sees when something goes wrong, see [Troubleshooting](../reference/troubleshooting.md).

## Table of contents <!-- omit in toc -->

- [Finding the CLI](#finding-the-cli)
- [Version requirement](#version-requirement)
- [Starting the CLI](#starting-the-cli)
- [The protocol](#the-protocol)
  - [Framing](#framing)
  - [Handshake](#handshake)
  - [Commands and responses](#commands-and-responses)
  - [Requests the CLI sends back](#requests-the-cli-sends-back)
- [First run and sign-in](#first-run-and-sign-in)
- [Lifecycle](#lifecycle)
- [Failures](#failures)

## Finding the CLI

The extension looks for a working `omp` in a fixed order and stops at the first candidate that answers a version probe. A configured path is the exception: it is used alone.

```mermaid
flowchart TD
    A[Extension setting: explicit path or source checkout] -->|answers --version| OK[Use it]
    A -->|fails| X[Error naming the setting: no fallback]
    S[Setting empty] --> B[PATH of the editor process]
    B -->|not found| D[Well-known install directories]
    D -->|not found| E[Bun global install of the omp package]
    E -->|not found| F[No CLI: session deferred, chat explains the fix]
    B --> OK
    D --> OK
    E --> OK
    OK -->|older than recommended| T[Warning: update suggested, the CLI still starts]
```

| Rule | Why |
| --- | --- |
| A configured path is used alone, with no fallback. It can name the compiled binary or a source entrypoint run through Bun, and a leading `~` is expanded | Silently running another `omp` would hide the mistake |
| The login shell is not probed | The editor already inherits the login shell's `PATH` at startup, so the `PATH` step sees what the terminal sees. A user whose editor cannot resolve it sets the path explicitly |
| A candidate counts only if its version probe answers in time | A hung binary must not block startup |
| Discovery resolves the executable before probing, and the session launches that same executable even when its working folder changes | The probed binary and the running binary must be the same |
| Bun package installations use the package's declared entrypoint and a resolved Bun executable when the package can be associated with the installation | The launcher script alone cannot be run directly |
| For a custom Bun installation the launcher must be associable with its package; directories set only in Bun's configuration file may need the matching environment variables. Ambiguous installations are not guessed | A wrong guess starts the wrong program |
| The CLI starts without a shell. Windows `.cmd` and `.bat` wrappers are unsupported and give guidance instead of being run | Running through a shell changes quoting and hides the real process |

When nothing is found, the chat shows a setup screen and the extension stays loaded without a session.

## Version requirement

The extension is built and tested against one `omp` release. The version check only warns; it never stops a CLI from starting.

- Discovery reads the version the binary prints. When it is older than the recommended release, the extension warns once per mode and version in the window, and the CLI still starts.
- An older CLI can still be incompatible: it can fail the protocol v2 handshake, or reject a command the extension sends during startup or later. When a start fails on an older CLI, or the handshake fails, the error adds how to update: `omp update --stable` on the host, a newer image in a container.
- During connection the extension asks the CLI to turn on structured questions. If the CLI refuses, or does not understand the request, the connection fails with a message asking the user to update `omp`.
- The protocol has no capability negotiation. Message size limits and chunking are negotiated, but nothing reports which commands a version supports. The extension therefore recommends one baseline version instead of guessing feature by feature.

## Starting the CLI

Each conversation starts its own CLI process in RPC mode, rooted in a working folder. The processes are independent: one crashing, restarting or switching sessions never affects another. See [What a conversation owns](conversations.md#what-a-conversation-owns).

| Question | Rule |
| --- | --- |
| Which working folder? | A new tab uses the active editor's workspace folder, otherwise the first folder, otherwise home (with a logged warning). A split pane inherits the folder of the pane it splits. A resumed session uses its saved working directory when that is accessible |
| Which extra folders? | Every open workspace folder is passed as an additional directory, including the launch folder, so resuming in another folder does not hide the original one |
| Does the folder change later? | No. Attaching a file or changing editor focus never changes the working directory or restarts the CLI. The agent uses absolute paths or an explicit directory |
| How is a session resumed? | Through the CLI's resume argument at launch, not by creating a session and switching afterward |
| What does New Session do? | It creates a session inside the existing process, then restores the editor's workspace folders before sending is enabled. The launch arguments do not change when the active session changes |
| Which extra arguments? | Those from the settings, appended last |
| What about output? | Colour codes are off, so standard output carries only protocol messages. Standard error is the CLI's own log: copied to the output channel, with the last lines kept for error reports |
| Which approval flag? | None, ever. Policy stays whatever the user configured in `omp` (see [Who decides](approvals-and-questions.md#who-decides)) |

When a window opens, each restored conversation resumes its saved session if automatic startup is on. A conversation opened later with a new tab always starts at once. **Restart CLI** resumes the current session of the conversation it acts on: the focused one from the Command Palette, or the one whose banner or header holds the button.

## The protocol

The extension and the CLI exchange JSON messages over the child's standard input and output. The channel is asynchronous and goes both ways: either side can speak at any time.

### Framing

Each message is one JSON object on one line. A message too large for one line is split by the CLI into numbered chunks.

| Rule | Reason |
| --- | --- |
| Output is buffered and split on line breaks before parsing | Output arrives in arbitrary pieces |
| Chunks are reassembled before the message is handled. An interrupted or out-of-order sequence, an invalid chunk, or a size beyond the limit is a protocol error | A message put together wrongly is worse than one that is lost |
| A protocol error stops the CLI and disconnects the connection. Output still arriving is ignored and the conversation stays available for a manual restart | The extension cannot tell which responses or turn events it lost |
| Each incoming line is bounded by the protocol's UTF-8 frame limit, newline included. A longer line is discarded even before a newline arrives, which is logged as a protocol error and stops the CLI | Memory must stay bounded. Large logical messages still work through chunking |
| A line that is not JSON is logged and dropped. Chunks received before protocol negotiation are a protocol failure | Unknown input never crashes a session |
| Every subscriber to incoming frames, events and exits is called independently. One that throws is logged, stays subscribed and blocks no other | One faulty consumer must not silence the rest |

### Handshake

The CLI announces itself first. The extension then upgrades the protocol so large messages can be chunked, and holds every other command until the upgrade is confirmed.

```mermaid
sequenceDiagram
    participant E as Extension
    participant C as omp CLI

    C->>E: ready (supported protocol versions, size limits)
    E->>C: negotiate protocol v2
    Note over E: other commands wait in a queue
    C-->>E: other events may arrive here
    C->>E: negotiation accepted
    E->>C: queued commands, in order
    E->>C: enable structured questions
    E->>C: get state, load history
    E->>C: register editor tools and the vscode:// scheme
    E->>C: subscribe to subagent progress
    Note over E: connection ready, prompts allowed
```

- Commands sent before the handshake are queued, not dropped. A dropped message is an agent that waits forever.
- The extension checks that the CLI advertises protocol v2 and compatible size limits. A rejected or invalid negotiation fails queued commands instead of sending them under the wrong protocol, and startup reports the negotiation failure, not a missing dialog capability.
- A startup deadline covers both the initial announcement and the negotiation. If either stalls, the connection fails with a handshake timeout, queued commands are rejected and the CLI is stopped. Late frames cannot revive the failed connection.
- The extension subscribes to protocol frames before starting the CLI, so an immediate announcement cannot be lost.
- The CLI may send events between a command and its response, even during the handshake. Messages are routed by type, never by position.
- Editor tools and the URI scheme belong to the CLI process, not to a session. They are registered once and stay valid after switching sessions.
- The subagent subscription starts at progress frames. It rises to token-level events only while a running subagent is open in the chat view, and falls back when that view closes (see [Subagent transcripts](sessions.md#subagent-transcripts)).
- A request raised by a CLI extension during the handshake is shown at once and answered at once, with the startup deadline paused (see [Requests while omp starts](approvals-and-questions.md#requests-while-omp-starts)).

### Commands and responses

A command the extension sends gets one response, matched by an id the extension generates.

| Situation | Behaviour |
| --- | --- |
| Response for an unknown id | Logged and dropped |
| Failed response | An error carrying the CLI's error code. The caller decides whether to retry (a busy history read is retried with backoff) |
| Malformed response with a known id | Fails that command at once, not at its deadline |
| Writing a command fails | That command returns a transport error; others are unaffected. A handshake write failure fails the connection; one-way reply write failures are logged |
| The CLI exits | Every pending command fails at once |
| A command is aborted locally | A late response is ignored, but the command's queue allowance stays until the response arrives or the allowance expires, because local cancellation does not cancel CLI work |
| Event envelope arrives | Validated before it can change session state (see below) |

**Deadlines.** Every wait is finite.

- Each command has a default response allowance, and long operations such as compaction use a longer one.
- After the handshake, a command that enters the CLI's queue gets the remaining allowances of earlier blocking commands plus its own. A command that bypasses the queue gets only its own. A command that starts through the queue and then runs in the background inherits waiting time without adding it for later commands.
- Deadlines are fixed when a command is dispatched. Completed commands stop contributing to new requests, but existing deadlines stay conservative upper bounds.

**A timeout stops the extension waiting, not the CLI executing.** The outcome is unknown: the command may still complete, and repeating a state-changing operation may apply it twice. Late response data is ignored. If creating or switching a session times out, or loading the changed session fails, the displayed conversation may no longer match the CLI. The connection becomes unavailable, prompts are blocked, and the conversation stays visible with a **Restart omp** banner. Late responses cannot make that connection usable again; restart resumes the last known session and reloads its history.

**Validation of events.** Event envelopes are checked before they change state.

- Known events and presentation updates the extension does not use are ignored with debug-level diagnostics, and their payloads stay opaque.
- Unknown events and malformed handled events produce warnings and are ignored.
- Diagnostics include only recognised protocol type and method names, never arbitrary names or message contents.
- A command catalog keeps its usable entries when another entry cannot be understood.
- An invalid blocking request still receives a cancellation or error.
- Message contents and native question batches are validated again before display.

### Requests the CLI sends back

The CLI also asks the extension for things, and its agent turn blocks until it gets an answer.

| The CLI asks for | The extension |
| --- | --- |
| A tool approval or a question for the user | Shows it in the chat and sends the user's answer |
| A generic choice, confirmation, text input or editor text | Shows a generic form and sends the answer |
| An editor tool call | Runs it against the editor and sends the result, also on failure |
| A `vscode://` read | Returns the live editor buffer, or an error |
| A plugin notification | Shows a notification card with its severity; no reply is expected |
| Opening a URL | Ignores it; no reply is expected |
| Cancelling an earlier request | Settles the request and ignores any late result; no reply is expected |

The one rule: **every blocking request gets exactly one answer**. A failure answers with an error or a cancellation, never with silence, because silence hangs the agent. An invalid structured question is cancelled at once for the same reason. Each answer carries the id of the request it answers. The CLI sends no acknowledgement, so the extension does not wait for one.

When the connection becomes unavailable, pending editor tool and URI requests are cancelled while the CLI can still receive replies, and late editor results are discarded. An editor operation already in progress can still finish; cancellation does not undo it.

## First run and sign-in

The extension does not provide a sign-in flow and does not open URLs requested by the CLI. The user configures a model and provider credentials through `omp` itself.

```mermaid
flowchart TD
    U[User configures omp separately] --> C[CLI has a model and provider credentials]
    C --> E[User starts or restarts the extension session]
    E --> M{Model configured?}
    M -->|yes| R[Session starts]
    M -->|no| N[Chat directs user to configure omp separately]
```

- **No model at all.** The CLI prints "No models available" on standard error and exits before sending anything. The chat asks the user to configure `omp` separately and offers a restart. The extension launches no terminal.
- **Auth failures look like failed turns.** An invalid key shows up as an assistant message that ended in error, not as a separate notice.

## Lifecycle

A connection moves through a small set of states. Pending user requests are not states: they are a set that can be non-empty while the connection is ready or streaming.

```mermaid
stateDiagram-v2
    [*] --> Untrusted: workspace not trusted
    [*] --> Startup: workspace trusted
    Untrusted --> Startup: trust granted
    state Startup <<choice>>
    Startup --> Locating: automatic startup enabled
    Startup --> NotRunning: automatic startup disabled
    NotRunning --> Locating: Restart CLI
    Locating --> Deferred: no CLI found
    Locating --> Starting: CLI found
    Starting --> Deferred: spawn failed
    Starting --> Handshaking: process running
    Handshaking --> Onboarding: exited with no models
    Handshaking --> Ready: state and history loaded
    Ready --> Streaming: prompt sent
    Streaming --> Ready: turn ended
    Ready --> Dead: CLI exited
    Streaming --> Dead: CLI exited
    Dead --> Starting: Restart CLI
    Deferred --> Starting: Restart CLI
    Onboarding --> Starting: Restart CLI
```

| Event | Semantics |
| --- | --- |
| **Restart** | Applies to one conversation. It retains the chat and shows connection progress while replacing that conversation's connection. Sending stays disabled until the replacement is ready. If startup fails, the conversation, an error and the restart action remain, including after reloading the chat. If a session was open, the new CLI resumes it; an unavailable saved model falls back to the fresh CLI's selected model with an informational warning. A dead connection is never reused. A change to the CLI path or launch arguments offers to restart every conversation instead |
| **Session change** | Not connection progress. New Session and switching keep the running CLI and only disable sending until the replacement conversation is ready, so no connection notice appears |
| **Startup selection** | Automatic startup and the first manual launch use the same recovery. See below |
| **Shutdown** | Asks each CLI to stop, and kills one that has not exited after a short grace period. Closing a tab shuts down only that conversation's CLI. An orphaned agent would keep a model connection open |
| **Crash** | Fails pending commands and marks that conversation's connection disconnected; other conversations keep running. Unfinished replies and tools are marked interrupted, and pending approvals, questions and queued prompts are cleared without replaying them. The conversation stays visible with a banner offering **Restart omp**. The extension never restarts automatically |

Startup selection follows these rules:

- No saved session, or a saved session that is unavailable (including one that disappears during a restore attempt): open a fresh chat silently.
- A failed restore of an available session: try a fresh connection.
- An unavailable saved model: recover the saved conversation automatically with the fresh CLI's selected model. Other restore failures show an error.
- A replacement becomes the saved selection only after it connects successfully. If replacement startup also fails, the previous selection stays saved, the chat shows a disconnected state and **Restart CLI** stays available.

## Failures

Each kind of failure has a fixed place where the user sees it, chosen where the error is raised, not where it is caught.

| Failure | What the user sees |
| --- | --- |
| No CLI found, spawn failure, no model, CLI too old | A setup screen or chat error with guidance and a restart or settings action; details are in the log |
| Confirmed session restore or switch failure | An error explaining the failure; the current chat remains available. A missing saved model first falls back to the CLI-selected model, with a non-blocking warning naming both |
| Uncertain session change, failed reload, CLI exit, protocol error | A disconnected banner with **Restart omp**; sending stays disabled until a new connection is ready |
| Malformed or unknown message | Logged and dropped; the session continues |
| Command error | Shown by the action that sent the command; busy history reads retry silently |
| Editor tool failure | Returned to the agent as a tool error, not shown as a UI failure |
| Protocol frame or extension error | An error card in the conversation; a lost message completion clears its preview |
| User cancelled | Nothing; cancellation is silent |

Security-relevant ambiguity fails closed: an approval that cannot be matched to a tool is still shown to the user. Cosmetic ambiguity fails open: a card that cannot be placed is shown on its own.
