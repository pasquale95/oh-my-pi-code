# Sessions and sync

What a session is, how the extension starts, lists and switches sessions, and how the chat view always shows the session's true state, even after the view reloads.

Sessions belong to the CLI. The extension holds a live copy of the one open in each conversation and mirrors it into the chat view. Everything on this page applies to one conversation; [Conversations and layout](conversations.md#conversation-and-layout) describes how several coexist. For the user's view, see [Sessions](../guides/sessions.md).

## Table of contents <!-- omit in toc -->

- [What a session is](#what-a-session-is)
- [Starting and switching](#starting-and-switching)
- [Listing sessions](#listing-sessions)
- [Keeping state current](#keeping-state-current)
- [Snapshots and deltas](#snapshots-and-deltas)
- [Restoring the transcript](#restoring-the-transcript)
- [Subagent transcripts](#subagent-transcripts)
- [Branching](#branching)
- [Compaction and handoff](#compaction-and-handoff)

## What a session is

A session is one conversation with the agent: its messages, tool calls, model and settings. The CLI creates it, owns it and saves it as a file on disk.

- One CLI process serves one conversation, and so one session at a time. It can start a new session or switch to another without restarting. A second conversation in another tab has its own process and session.
- The session's identity, title, model and thinking level come from the CLI's state. The extension never invents them.
- Session files live next to each other in a directory the CLI picks for the workspace. The extension reads them but never writes them. The only exception is deletion, which the user asks for explicitly (see [Listing sessions](#listing-sessions)).

## Starting and switching

The user can start a new session, switch to an existing one, or restart the CLI on the current one. Every path ends the same way: re-read the CLI's state and rebuild the transcript.

```mermaid
sequenceDiagram
    participant U as User
    participant H as Extension host
    participant C as omp CLI
    participant W as Chat view

    U->>H: new session / switch session
    H->>C: new session or switch to session file
    C-->>H: done (or cancelled)
    Note over H: cancelled: nothing changes
    H->>H: cancel pending requests, drop queued prompts
    H->>H: clear mode toggles and subagents
    H->>C: get state
    H->>H: load the session's history
    H->>W: session state + transcript replaced
```

What resets when the session changes, and when `/clear` empties the conversation in place:

| State | On new or switch | On clear |
| --- | --- | --- |
| Transcript | Replaced by the new session's history | Emptied, with a notice of how many messages were dropped |
| Pending approvals and questions | Cancelled, and the CLI is told | Cancelled, and the CLI is told |
| Queued prompts and streaming flag | Cleared | Cleared |
| Unsent draft and selected attachments | Cleared | Kept |
| Mode toggles | Read from the CLI's state, which reports Fast, Advisor, Extended context and Computer use | Kept; the session is the same |
| Subagent list and open subagent view | Emptied and closed | Kept, as the CLI's registry reports them |
| Side questions | Popup closed; the new session's side questions are loaded | Kept |
| Editor tools and `vscode://` scheme | Kept; they belong to the CLI process | Kept |

### Rules

These rules decide what happens when a change fails, is cancelled or races with another.

- **Cancelled is not failure.** If the CLI reports the change as cancelled, nothing is reset.
- **Only a proven refusal keeps the chat.** The CLI can fail part-way through a change after it has already emptied the conversation. Only a refusal the CLI makes before it touches anything keeps the session as it was: a busy refusal, or a switch refused because of its model. An error then names the reason once. Nothing is shown when the pane closed or its connection was replaced meanwhile.
- **The first session keeps the view.** The first session identified during startup keeps the existing chat view and draft. A temporarily missing session identity also preserves them; a different session resets session-specific UI.
- **Changes run in order.** Session changes, including model recovery and history loading, run in the order requested. A later selection waits for the earlier change, so an older history can never replace the active conversation.
- **Uncertain outcome blocks sending.** A timed-out session change may still complete inside the CLI. To avoid sending prompts to a different session than the one displayed, the extension keeps the visible chat, disables sending and offers **Restart omp**. The same applies when a successful change cannot load its conversation, and when a change fails without a proven refusal. Restart opens the last known session through a new connection first.
- **Restart resumes.** **Restart CLI** builds a new connection that resumes the current session file (see [Lifecycle](cli-connection.md#lifecycle)).
- **Saved selection.** The workspace remembers each conversation's selected session with the layout, but only after that conversation's connection is ready. If no session is selected or the saved one is unavailable, the conversation opens fresh without a warning. If restoring an available session fails, it tries a fresh CLI session. If the saved model is unavailable, it reopens the saved conversation with the fresh CLI's selected model, keeping the history. Other restore failures keep the fresh chat and show an error. If replacement startup also fails, the previous selection stays saved.
- **Manual switch with a missing model.** The extension retries once with the CLI's current model and shows a non-blocking warning naming both models. If the CLI refuses the retry too, the current session stays selected and an error is shown. Any other failure blocks sending as above.
- **Titles.** A rename goes through the CLI's own rename command, the only path where the CLI reports a title back. After the first real prompt, the extension asks the CLI to generate a title if the session has none and the CLI supports it. Automatic naming stops after three attempts per session; that limit counts only the extension's own requests. A title that arrives for a session the user has already left is ignored.

## Listing sessions

The protocol has no command that lists sessions. The extension finds them on disk instead.

```mermaid
flowchart LR
    S[Current session file] --> D[Its directory]
    D --> F[Every session file there]
    F --> H[Read the first two lines]
    H --> L[Title, id, start time]
    F --> U[Read up to the first user message]
    U --> L
    F --> M[Read the file's modification time]
    M --> L
    L --> P[Session switcher, current session first]
```

| Rule | Reason |
| --- | --- |
| A file starts with up to two header lines: an optional title line rewritten in place when the title changes, then the session line with id, start time, working directory and title | The title can change without rewriting the file |
| The id comes from the header, never from the file name | The CLI can reuse a file for a new session |
| A file without a valid header is skipped | There is nothing meaningful to show |
| A session with neither a title nor a message is left out, except the current one | Nothing to resume |
| Each file is read past its header only up to the first user message | A long transcript costs little |
| The current session comes first; the rest sort by modification time, then creation time, then path | Matches the CLI's own picker. Modification time costs one metadata lookup per file; copying or syncing a session can change its position without new activity |
| Search uses the same matching as the model picker over title and first user line: every word must appear, letters in a row, ignoring case and separators; exact matches rank before prefixes and substrings; scattered letters never match | One matching behaviour across pickers |

Two actions reach beyond switching:

- **Open in new tab.** A session open in another pane, or being opened there, is never opened twice: the action selects its tab and focuses its pane (see [One session in one pane](conversations.md#one-session-in-one-pane)).
- **Delete.** The user confirms in an editor dialog that warns it cannot be undone. The extension removes the session's artifacts folder and backups, then the session file last, so a deletion that fails part-way leaves the session in the list. A session open in any pane is refused however its path is written, because its process may still write to it; the check runs again after the confirmation. Deleting the *current* session first starts a new session in the pane and only then removes the old files, so omp never writes to a deleted file.

`/resume` and `/delete` in the composer, and the matching Command Palette commands, are handled by the extension because omp offers them only in its terminal; a plugin, custom or file command with the same name wins.

## Keeping state current

The extension must re-read state after commands that change it, because the CLI does not report those changes on its own.

- Changing or cycling the model, setting or cycling the thinking level, signing in, starting a session and switching session send no update event. After each one the extension asks the CLI for its state again and pushes the result to the view.
- The CLI does send an event when it changes a session title. The extension applies it only if it belongs to the session still open.
- The thinking level is chosen from a fixed list. The CLI accepts any value without checking and an unknown one leaves the level empty, so free-form input is never passed through.

## Snapshots and deltas

The extension host holds the only authoritative copy of the view state. The chat view is a renderer that can be destroyed and rebuilt at any time, so it gets state over two channels.

```mermaid
sequenceDiagram
    participant C as omp CLI
    participant H as Extension host
    participant W as Chat view

    W->>H: ready
    H->>W: snapshot (complete state)
    loop as the session changes
        C->>H: events
        H->>H: update the state
        H->>W: delta (one changed piece)
    end
    W->>H: intent (prompt, answer, open file...)
    Note over W: view reloads
    W->>H: ready
    H->>W: snapshot again
```

| Rule | Meaning |
| --- | --- |
| A snapshot is complete | It holds connection and session state, transcript, streaming message, running tools, subagents and the open subagent view, side questions and the open popup, pending approvals, the open question, generic requests, queued prompts, available commands, active file and mode toggles. Each conversation has its own snapshot and deltas tagged with its id; a reloaded view first receives the layout, then one snapshot per conversation |
| A delta is incremental | It replaces one piece of the snapshot. A delta that arrives before any snapshot is dropped, not guessed at |
| A field only a delta carries is a bug | It would be lost on the next reload |
| The view sends intents, not commands | "Prompt this", "approve that". The host turns them into protocol messages |
| Local view state is only what the host does not need | A draft, an expanded card, a highlighted row. A sent prompt is echoed at once and replaced when the real entry arrives |
| A turn counts as running if the CLI said a turn started or a message is still streaming | A view reloaded mid-turn shows Stop, not Send |

**Coalescing.** The streaming message and the running tools (of the main session and of an open subagent) and each side-question topic can change once per token, and a background job replaces its row with every piece of output. Replaced rows are held per row, so jobs that print at the same time never drop each other's output. The host keeps only the newest value and sends it about once per frame. A side-question topic is held per topic so one never replaces another. Any other delta first sends the held values, so the view never sees changes out of order.

**Incremental CLI messages.** The CLI sends the full start and terminal assistant messages, with content increments and provider restart signals between them. The host rebuilds the live message before coalescing, and clears the previous attempt's preview when the provider restarts.

**Bounded view queries.** If a model, session, statistics or mention query fails, the host reports it at once so the view can stop waiting and show an error. A local timeout is only the safety net when no reply arrives. A replacement snapshot, a session change or a lost connection cancels outstanding waits, and late replies are ignored.

## Restoring the transcript

When a connection opens or the session changes, the transcript is rebuilt from the session's active conversation path. The live stream then continues on top of it.

```mermaid
flowchart TD
    A[Connection opens or session changes] --> B[Ask omp for entries and the active endpoint]
    B --> C[Select the active conversation path]
    C --> D[Hide entries before the latest clear boundary]
    D --> E[Replace the transcript]
```

- omp reports which endpoint of its session tree is active, and the transcript shows only that path. A session rewound or branched elsewhere keeps its other paths on disk but never mixes them into the conversation on screen.
- A `/clear` boundary hides what came before it, matching what the CLI itself treats as the current conversation.
- Saved images are recovered from CLI-owned image storage when available. Missing or unreadable data leaves an unavailable-image placeholder.
- A rebuilt transcript replaces the view's scrollback; it is never appended to it.
- Hiding the sidebar keeps the view alive. A recreated view gets the layout and a fresh snapshot of each conversation as soon as it says it is ready.
- Restoring a conversation never continues an interrupted turn or replays pending approvals, questions or queued prompts.
- After a CLI restart, saved unfinished workers without a matching live worker are shown as interrupted. Saved completion and failure states stay available.
- Reloading the window restores the saved tabs and panes (see [Saving and restoring](conversations.md#saving-and-restoring)). A selection whose file is missing, unreadable or without a valid header gets a warning and a fresh session in that pane. Starting or switching sessions updates the remembered selection immediately, and closing the pane forgets it.

## Subagent transcripts

A subagent opened in the chat view shows its own conversation. The host owns which subagents are open, from the outermost to the one on screen, so a reloaded view returns to the same level.

```mermaid
sequenceDiagram
    participant W as Chat view
    participant H as Extension host
    participant C as omp CLI
    participant F as Subagent file

    W->>H: open subagent
    H->>C: subscribe to subagent events (only while it runs)
    C-->>H: events, held
    H->>F: read the whole file
    H->>H: rebuild, then apply held events
    H->>W: subagent view replaced
    loop while it runs
        C-->>H: subagent event
        H->>W: subagent view delta
    end
    C-->>H: subagent ended
    H->>F: read the whole file again
    H->>W: subagent view replaced
```

| Rule | Reason |
| --- | --- |
| The saved file is always the source of a subagent's history, live or restored. It sits in a folder named after its parent's file, at every nesting level. An id that could reach outside that folder is refused | One source of truth, and no path traversal |
| Events are subscribed before the file is read and held until it is applied. A message from both the file and an event is shown once | The CLI saves and reports a finished message in no fixed order |
| Token-level events are turned on only while a running subagent is open and off again when the view closes; otherwise only progress frames arrive. A level counts as set only once omp accepted it, so a refused change is asked for again, and overlapping opens and closes end at the level the latest view needs | omp cannot send the events of one subagent only |
| The file is read once more when the subagent ends | The view shows exactly what was saved |
| A missing file opens an empty view that says so. Nested workers are restored from the subagent's own saved Task results | |
| When the view reads the file it fills in model, thinking level and role the file records, keeping values the worker already has | The Task result is written at start, often before omp picks a model |
| Messages and Stop sent from a subagent view reach only that subagent, and only while it runs in the current CLI process | The main agent never sees them |
| A view is published together with its transcript | A reload during loading never shows the new name over the old transcript |

Starting, switching or branching the session closes the view and turns token-level events off once omp accepted the change; a cancelled change leaves it open. Losing the session closes it at once. While a change runs no subagent opens, and a click made before an accepted change is dropped even when it arrives later, because every conversation's main chat looks the same. Every open, back, message and stop names the conversation it came from; one meant for a conversation the host already left is never sent anywhere else.

## Branching

Branches live inside one session. Every message records the message it follows, so rewinding and then writing again adds a second branch to the same session instead of creating a new one. omp owns the operation and reports which branch is active. The extension sends the selected message's identity, rebuilds the conversation from what omp reports, and restores that message into the composer.

```mermaid
flowchart LR
  A[Message A] --> B[Message B]
  B --> C[Message C]
  C --> D[Message D]
  B --> E[Message E]
  E --> F[Message F]
  classDef active fill:#cfe8ff,stroke:#2f6fb3
  class A,B,E,F active
```

In the diagram the highlighted path is the active branch. The transcript shows A, B, E and F; C and D stay in the session and can be returned to.

| Operation | Effect |
| --- | --- |
| Branch from a message (`/branch`) | Rewinds the active branch to just before the message. It returns to the composer as an unsent draft; sending it, edited or not, starts a new branch. Rewound messages are not deleted |
| `/tree` | Moves between branches. Choosing a message on the active branch rewinds like `/branch`; choosing another branch switches to its end |
| `/fork` | Copies the whole session into a new session and switches to it. The original is untouched and no draft is restored |

- Rewinding and moving are unavailable while a turn is running or the connection is not ready; forking and clearing are refused while a turn is running. A refused operation leaves the conversation as it was.
- The session keeps its identity through a rewind or a move, so the conversation continues in the same file.
- omp does not remember which branch was active. On load, the active branch is the one holding the newest message, so a move not followed by a new message does not survive a restart. Nothing is lost. Reloading the chat view keeps the exact branch, because omp still holds it in memory.
- A pending branch draft survives a chat-view reload only for its own session. Leaving that session discards it, so another session never inherits its text or images.
- Attached files are not restored into the draft, and an image whose saved data is gone is simply absent.
- What these operations do to workspace files is omp's behaviour, not a rollback the extension performs.

## Compaction and handoff

Compaction and handoff both rewrite what the agent remembers. The CLI keeps the same session, writes a summary into it, and keeps the most recent messages.

| Command | What the CLI writes | How the extension follows it |
| --- | --- | --- |
| `/compact`, or **Compact Session**, optionally with a mode and focus | A summary from the configured or chosen compaction method | Sent as a prompt, so a mode such as `/compact soft` reaches the CLI. The CLI announces every manual compaction with start and end events, and those drive the busy state |
| `/handoff`, or **Hand Off Session**, optionally with focus | A handoff document the agent writes for another instance of itself | One blocking handoff command that drives the busy state. The CLI refuses it while a reply is streaming and reports the reason |
| `/handoff --local` | A brief built from the session file, without a model | One handoff command with no busy state. The session is unchanged, so the transcript is not rebuilt; a notice names the saved file |

- A failure of either command appears as an error in the chat.
- After a committed compaction or handoff the extension re-reads state and rebuilds the transcript. A row at the point of change shows the summary or handoff document. Notices that arrived since it began, such as omp reporting it could not free enough context, stay at the end of the rebuilt transcript; omp does not save them, so a reload drops them.
- A compaction with nothing to do, or a cancelled handoff, changes nothing and the transcript is not reloaded.
- Automatic compaction shows the same busy state and summary row. The transcript rebuilds when the running or retried turn has ended. If another turn starts during the reload, the live reply stays intact and the rebuild waits for the next idle point.

### Earlier history

After a compaction or handoff the transcript starts at what the agent still remembers. The earlier messages stay in the session file and can be shown again.

- Showing them reloads the full history above the kept messages, keeps the reader on the message they were reading, and moves the control to the point where the history was split. Shown messages behave like any saved message, so a conversation can still branch from one.
- Showing or hiding is unavailable while a turn or a compaction runs, because the transcript is rebuilt.
- The choice belongs to the open session. A new compaction or handoff, another session, or a change of the setting that controls this view starts collapsed again.
- A conversation the CLI cleared never shows what came before the clear. With the setting off, the whole history stays visible and the control does not appear.
