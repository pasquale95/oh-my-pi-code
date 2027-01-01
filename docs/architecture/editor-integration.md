# Editor integration

What the agent can do in the editor, and what the editor gives the agent. The agent runs in the CLI and has its own file tools; the extension adds a few editor-only abilities on top and turns editor context and transcript links into things the user can click.

For how to use editor context, see [Editor context](../guides/editor-context.md).

## Table of contents <!-- omit in toc -->

- [Two directions](#two-directions)
- [Editor tools](#editor-tools)
  - [How the agent reaches them](#how-the-agent-reaches-them)
  - [Rules](#rules)
- [Live buffers: the vscode scheme](#live-buffers-the-vscode-scheme)
- [Context in prompts](#context-in-prompts)
- [File links in the transcript](#file-links-in-the-transcript)
- [Diffs](#diffs)

## Two directions

Editor integration runs both ways, but the agent only ever reaches the editor through capabilities the extension registered with the CLI.

```mermaid
flowchart LR
    subgraph Agent side
        A[Agent in omp CLI]
    end
    subgraph Editor side
        T[Editor tools]
        U[vscode:// buffers]
        X[Context from the user]
        L[Clickable file links]
    end
    A -->|calls| T
    A -->|reads| U
    X -->|"@file and selection references in the prompt"| A
    A -->|"file paths in answers"| L
```

| Direction | Mechanism |
| --- | --- |
| Agent to editor | Tools the agent can call, and a URI scheme it can read from |
| Editor to agent | The user adds files or selections to a prompt as references the agent resolves itself |
| Agent to user | File paths in the agent's answers become links that open the editor |

## Editor tools

The extension registers its editor tools once, when the connection opens. They belong to the CLI process, so they stay available after a session switch.

| Tool | What it does |
| --- | --- |
| Open file | Opens a working-folder-relative or absolute path in a normal editor tab, optionally at a line |
| Get selection | Returns the active editor's selection: file, line range and text |
| Get diagnostics | Returns the editor's errors and warnings for one file. The file path is required |
| Get debug state | Returns where the user's paused debug session stands: the focused frame and the call stack of its thread, each frame with its function, file and line |

- The tools and their arguments are the extension's own design. The CLI only requires a name, a description and a JSON schema for the arguments.
- The selection tool is registered as hidden: the agent can call it on purpose, but it is not offered by default next to the built-in tools.
- A relative path is resolved against the session's working directory.
- **Debug state is read-only and returns locations only.** It never reads variable values, which can hold secrets, and never steps, continues or changes breakpoints, because host tools are not covered by the CLI's approval policy. Running a debugger on the agent's behalf belongs to the CLI's own debug tool.
- It reports a paused session only when the user's focus is on a stack frame; a focused thread without a frame is running. It asks the debugger for the top of the stack and fails with an error if the debugger does not answer in time. Code only the debugger holds, such as evaluated code, is labelled as such rather than shown as a workspace file. The focused frame is marked when it is among the frames shown; when it lies deeper, or the debugger renumbers frames on every request, the tool says the focus is unknown.

### How the agent reaches them

The tools are discoverable, not essential. The agent does not see them in its top-level tool list. While the shell tool is active, the CLI offers them as commands the agent runs through it, and the agent can ask a command for its usage first.

```mermaid
sequenceDiagram
    participant M as Model
    participant C as omp CLI
    participant H as Extension host
    participant V as Editor

    H->>C: register editor tools (at connection)
    M->>C: shell call running the editor tool's command
    C->>C: check arguments against the schema
    C->>H: host tool call (id, tool, arguments)
    H->>V: open file / read selection / read diagnostics / read debug state
    V-->>H: result or failure
    H->>C: host tool result (same id, error flag)
    C-->>M: shell result with the tool's output
```

- An essential tool would sit in the model's tool list on every turn and cost tokens each time. A discoverable tool costs nothing until the model needs it.
- The command is plain transport. The CLI checks the arguments against the same schema and dispatches to the same handler, so arguments and results match a direct call.
- When the user's CLI settings turn tool commands off or the shell tool is inactive, the tools are offered as ordinary tools instead. Either way the host receives the same call.
- A call through a command shows in the transcript as a shell command card, not a dedicated editor-tool card. An approval the CLI asks for such a call is shown on its own, because it names the editor tool while the running card is the shell's.

### Rules

Editor tools follow the same "every request gets an answer" rule as the rest of the protocol (see [Requests the CLI sends back](cli-connection.md#requests-the-cli-sends-back)).

- A tool never throws. Bad arguments, an unknown tool name or an editor failure all come back to the agent as a tool error so it can react, and are never shown to the user as a UI error.
- The result echoes the id of the CLI's request, not the id of the model's tool call.
- Cancellation settles a pending request and discards a late result. An editor operation already in progress can still finish, because the editor API cannot undo it.

## Live buffers: the vscode scheme

The extension registers a read-only `vscode://` scheme, so the agent can read what the user sees in the editor instead of what is saved on disk.

```mermaid
sequenceDiagram
    participant M as Model
    participant C as omp CLI
    participant H as Extension host
    participant V as Editor

    M->>C: read vscode://src/app.ts
    C->>H: URI request (read, URL)
    H->>H: turn the URL into a workspace path
    H->>V: open the document
    V-->>H: in-memory text, including unsaved edits
    H->>C: URI result (text, or an error)
    C-->>M: file content
```

| Rule | Detail |
| --- | --- |
| Live first | A read returns the live buffer when the file is open, and the file on disk otherwise |
| Read-only | A write is refused with an error |
| Contained | Only files inside a folder open in the window are read. In a multi-folder window every open folder counts, not just the agent's working directory. The path is resolved to its real location first, so a symbolic link cannot lead out. With no folder open, every read is refused |
| Refusal is an answer | A refused read returns an error saying the file is outside the workspace folders, and opens nothing, so the agent reads it with its own file tools where its own policy applies. An unsaved buffer outside every folder stays unreadable, because unsaved text is only reachable through this scheme |
| Relative paths | Anchored to the folder the agent runs in: leading slashes are dropped, so `vscode://src/app.ts` and `vscode:///src/app.ts` both open `src/app.ts` there, and `vscode:///tmp/example.ts` opens `tmp/example.ts` inside that folder, not `/tmp/example.ts`. An absolute path still reaches a file in another open folder |
| Bad input | A URL that does not parse into a path, or a file that cannot be opened, returns an error |

URI reads are a separate mechanism from editor tools and do not go through the tool lookup. The security reasoning is in [Reads for the agent](security.md#reads-for-the-agent).

## Context in prompts

Editor context is added to a prompt as text the user can see and edit, never as a hidden payload. The protocol has no separate "context" message: everything travels inside the prompt text.

```mermaid
flowchart TD
    A["Add File or Selection to Chat (Cmd+L / Ctrl+L)"] --> B{Selection?}
    B -->|yes| S["@path:Lstart-Lend inserted in the draft"]
    B -->|no| F["@path inserted in the draft"]
    P["@ palette pick"] --> F
    C[Active-file candidate attached] --> O["opened-file tag appended to the prompt"]
    S --> W[Prompt text sent to the CLI]
    F --> W
    O --> W
```

| Rule | Detail |
| --- | --- |
| Mentions are the CLI's syntax | File and selection references are `@` mentions, the same form a user types. The agent reads the file itself; a selection carries only its line range. The CLI may expand them before the model receives the prompt |
| Relative or absolute | A reference is relative only when the file is inside the only workspace folder and that folder is the session's working directory. Otherwise it is absolute, so same-named files in different folders stay distinct. Cross-folder mentions in the draft keep absolute paths so the CLI can resolve them |
| Exact files | Every path the palette offers names an exact file. Labels are short, include the owning folder in multi-folder windows, and show absolute paths when two folders share a name |
| The active file is a candidate | It is added only when the user attaches it, then as an opened-file tag at the end of the next prompt, which clears it. Slash commands skip it and leave it attached, unless they change the session. It is not added again when the draft already mentions the file |
| Dropped files are copies | A webview learns a dropped file's content but not its path. An image the model accepts travels inside the prompt. Any other file is saved in the session's artifacts folder when the message is sent, and its copy is attached like a picked file. A container sees that folder, and deleting the session removes it. If a copy cannot be saved, the message is not sent and the draft stays |
| Dropped files have size limits | The limit covers all copies of one message, because they cross to the host in one piece. Images have their own total, because omp discards a prompt that is too large |
| Added while loading | Files and selections added while the chat loads appear in the draft when the composer is ready |
| References need confirmation | A mention shows as a file reference only after the host confirms the file exists. An excluded file can still be referenced explicitly, because search exclusions control suggestions, not existence. A missing file or a failed check leaves plain text |
| omp's mention rules | A mention starts at the beginning of the text or after whitespace, an opening bracket or a quote, so email addresses stay text. Sentence-ending punctuation after a mention is not part of the path. A path omp would read differently, such as one containing `@`, is inserted in quotes. Markdown code blocks, inline code and a review prompt's diff keep their original content and create no attachment cards; that diff renders as a highlighted diff block |
| Attachment cards | In the composer they use the same labels as suggestions. A sent message has a card only for an attached file its text does not mention. Cards and references in the text show the filename when no other file in that message shares it, and the full path otherwise. The prompt keeps the file reference |

**File search.** The `@` palette searches workspace paths without regard to case. Typed characters must appear in order with gaps allowed, so `apts` matches `App.tsx` and `tsap` does not. Exact matches, prefixes, contiguous matches and smaller gaps rank higher, and equal quality prefers filename matches over directory-only matches. Each workspace folder's effective `files.exclude` and unconditional `search.exclude` settings apply, including directory exclusions, and the result-limit setting caps the list after ranking. Discovery starts when the palette opens; typing filters the loaded paths without another workspace search, and files created or removed meanwhile show up the next time it opens.

## File links in the transcript

Local file references in the transcript open in the editor. This section covers how a link becomes a file and a line; which links are allowed at all is described in [Links](security.md#links).

| Link | Opens |
| --- | --- |
| `src/app.ts` | The file |
| `src/app.ts#L55`, `src/app.ts#55` | The file at line 55 |
| `src/app.ts#L55-L60` | The file at line 55, the start of the range |
| `@src/app.ts:L55-L60` mention, shown as `app.ts:55-60` | The file at line 55 |
| `docs/diagram.png` | The file in the editor's image viewer |

- The path is URL-decoded and resolved against the workspace the same way the open-file tool does.
- A fragment that is not a line or a line range is ignored, and the file opens at the top.
- A link with control characters or an undecodable path is not opened.

## Diffs

The extension does not open diff views of the agent's edits. Edits are reviewed through the CLI's own tool cards in the transcript. Some edit tools only report the final before-and-after text once they finish, so a diff before approval would not be reliable for every tool.
