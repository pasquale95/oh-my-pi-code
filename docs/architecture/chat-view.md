# Chat view

The architecture of the chat view: the webview that renders every conversation, what it keeps locally, what it asks the host to do, and who owns which key.

One chat view holds all tabs and split panes; everything below describes a single conversation unless it says otherwise. For how the chat is used, see [Chatting with the agent](../guides/chatting.md).

## Table of contents <!-- omit in toc -->

- [Role of the view](#role-of-the-view)
- [Rendering from snapshots](#rendering-from-snapshots)
- [Intents](#intents)
- [Structure](#structure)
- [Transcript rendering](#transcript-rendering)
- [Composer and palettes](#composer-and-palettes)
- [View modes owned by the host](#view-modes-owned-by-the-host)
- [Layout and focus](#layout-and-focus)
- [Shortcut ownership](#shortcut-ownership)

## Role of the view

The view is a renderer, not a source of truth. It can be destroyed and recreated at any time, and it never talks to the CLI or the editor itself.

```mermaid
flowchart LR
    H[Extension host: state] -->|layout, snapshots, deltas| V[Chat view: render]
    V -->|intents| H
    V --- L[Local state: draft, expanded cards, highlighted row, scroll]
```

- The host sends data; the view turns it into DOM. The view sends what the user did, as intents.
- The only state the view keeps is what the host does not need: the draft, open or closed disclosures, the highlighted row, scroll position.
- Until the CLI first connects the view shows a startup screen with no composer, so nothing typed can be lost if startup fails. Context added in the meantime reaches the draft once the composer exists. If the CLI never connects (missing, failed, or automatic startup off) the same screen becomes a setup screen.
- Everything the view is allowed to load or run is fixed by its content security policy (see [Webview isolation](security.md#webview-isolation)). Its strings come from the host-provided translation catalog (see [Choosing the language](localization.md#choosing-the-language)).

## Rendering from snapshots

State reaches the view in two forms: a complete snapshot after the view says it is ready, then deltas. The view never builds state from anything else. The full contract is in [Snapshots and deltas](sessions.md#snapshots-and-deltas).

| Rule | Consequence |
| --- | --- |
| A reload receives the layout, then one snapshot per conversation | Hiding or reloading the view loses nothing the host holds |
| Every message names its conversation | Each pane renders only its own conversation |
| A delta before a snapshot is dropped | The view never guesses |
| Streamed values arrive coalesced, about once per frame | A token flood cannot overwhelm rendering |
| A tab follows only a few summary values (status, title) | A background tab's streaming does not redraw the tab strip, and a hidden tab does no work for it |
| A sent prompt is shown at once, then replaced by the authoritative message when the CLI delivers it | The echo hides latency; text expansion and image normalization show up in the final message. A command handled without a turn clears its echo independently |
| Connection loss makes the draft read-only and disables model, thinking and mode controls, closing their pickers | The chat stays visible but nothing can be sent to a dead connection |
| Replacement snapshots, session changes and lost connections cancel outstanding view queries | Late replies are ignored |

## Intents

The view's only way to act is an intent: a small message naming what the user wants. The host validates it and turns it into protocol messages or editor calls.

```mermaid
sequenceDiagram
    participant U as User
    participant V as Chat view
    participant H as Extension host
    participant C as omp CLI

    U->>V: action
    V->>H: intent (names its conversation)
    H->>H: validate against current state
    alt valid
        H->>C: protocol command, or editor call
        H-->>V: delta
    else stale, repeated or unknown
        H--xV: dropped
    end
```

| Family | Examples |
| --- | --- |
| Conversation | Send, queue, steer, stop; answer an approval, question or generic request |
| Session | New, switch, rename, branch, fork, restart |
| Layout | New tab, split, close, focus, resize |
| Editor | Open a file, open tool input or output in an editor tab, attach a file or image |
| Queries | File search, model list, session list, statistics, GitHub issues, theme colors |

- An intent that names a conversation the host has already left is not sent anywhere else. A stale message or stop shows a warning; a stale open or back (for example the second click of a double click) is dropped silently because nothing is lost. Back always leaves the view on screen, so pressing it while a nested subagent loads cancels that load.
- Answers are checked against the request they claim to answer (see [Approvals and questions](approvals-and-questions.md)).
- Opening or leaving a subagent holds Send, Stop and Escape until the new conversation is on screen, so an intent can never reach the wrong conversation.
- A session change or rewind in preparation makes the input read-only and sending unavailable. Enter does not queue a message for later. A refused or cancelled branch leaves the draft available.

## Structure

The view is a tree: the tab strip holds tabs, a tab holds a tree of panes, and each pane is a full chat of its own.

```mermaid
flowchart TD
    ROOT[Chat view] --> TS[Tab strip, shown from two tabs]
    ROOT --> TAB[Selected tab: pane tree]
    TAB --> P1[Pane]
    TAB --> P2[Pane]
    P1 --> HD[Header]
    P1 --> TR[Transcript, scrollable]
    P1 --> DK[Dock: model, thinking, modes, plan, subagents, goal, loop]
    P1 --> CP[Composer, with the context bar on its top edge]
```

- The header and composer stay fixed around a scrollable transcript. Header buttons always act on their own pane's conversation.
- The activity row stays fixed above the composer, so a tall step or a reader who scrolled up never hides that the agent works or waits. It counts from the first message after the last reply that ended a run. The transcript shrinks to make room for it.
- Each pane owns its header, transcript, requests, popovers and composer. A pane's draft, scroll and disclosures survive tab switches, splits, resizes and the closing of other panes.
- The dock forwards model, thinking and mode choices to the CLI and shows the thinking level, Auto and the selectable efforts as the CLI reports them. The thinking-cycle key asks the CLI for its next level instead of computing one, so the order matches the terminal. The model picker holds the thinking slider of its highlighted model, with the levels the CLI offers for that model. A level for the current model is set at once; one for another model travels with the request that picks it, so the two cannot arrive apart.
- The context meter refreshes from the CLI after each completed message. While disconnected it still opens the last reported usage; loading the context breakdown and session totals needs a live connection. The compaction marks are the positions the CLI reports for the session or subagent on screen, and a position it does not report has no mark. The breakdown counts every message, so it is requested only while the popover is open. The CLI has none for subagents, which show their usage in one color.

## Transcript rendering

The transcript is the session history plus the live stream, drawn as one column. The view applies a fixed pipeline to untrusted content and reuses the CLI's own renderers for tools.

| Content | How it is rendered |
| --- | --- |
| Assistant and notice markdown | `omp`'s markdown renderer, then code highlighting, then sanitizing, then insertion (see [Rendering untrusted content](security.md#rendering-untrusted-content)) |
| Tool cards | `omp`'s tool renderers, fed data as properties, inside the view's own card |
| Edits | The view's own card, drawn from the per-file results `omp` reports |
| Code in replies, Bash input, evaluated code, changed lines of an edit | Highlighted with the editor's own grammars, colored from the editor theme's token colors |
| Mermaid diagrams | Rendered locally in a locked configuration as sanitized SVG images; unparsable source shows as a code block |
| Math | Typeset locally as native MathML after sanitizing; invalid formulas show their source |
| Tool-result images | Shown as thumbnails in an in-chat viewer; Escape or backdrop closes it and returns focus without answering a pending question |
| Full tool output | Opened on request in a read-only editor tab, without creating a workspace file |

- **Runs.** Consecutive tool calls and thoughts form one run, across message boundaries, until an answer or another event ends it. Thoughts in a row are one step with one scrolling window, which follows the newest line until something else comes after them. It then returns to its first line, unless the reader scrolled in it. The newest step of a live run shows whole, the last few show as lines, and older ones are held behind a counter. A tool the CLI reports as active shows whole until it ends, so calls that run at the same time are all open, even when a message already ended their run. A command in the background is never held, but folds to a line, because it can run for the whole session. Steps that wait for the user and running subagents always show whole. Folding only hides: every step stays mounted, so its disclosures and output survive, and a step or card that holds keyboard focus folds only after focus leaves it. A run's time comes from the message and tool-result timestamps.
- **Waits.** A background job belongs to the call that started it: the job's frames replace that call's result, so its step shows live output and ends with the job, also after its turn. The CLI does not always save how a job ended, so a running job counts only when the connected CLI process was seen running it; any other shows as pending. Until a job ends, the CLI saves only its launch output, so the host keeps the latest output of each job, also of one whose step is hidden, and a rebuilt transcript shows that output unless the CLI saved the end. A wait for jobs that the call right before it started draws nothing, and that call stays whole while the agent waits. A wait that brought nothing new gives way to the next one. Every other wait is a step named after its job or listing its jobs above the full result, and a failed wait always shows.
- **Typing.** Streamed answers and thoughts are shown at a steady pace that catches up with a burst within about a second. Reopened chats, text that arrived in a hidden tab, replaced text and reduced motion show text at once.
- **Following.** New content follows the bottom only while the reader is near it. Scrolling back pauses following; sending a message returns to the bottom.
- **Stable layout.** Making a saved message branchable, rebuilding history, and showing or hiding earlier messages preserve the reader's scroll position and expanded details. Loading indicators and assistant controls reserve their space while streaming, so stopping a reply does not shift the interruption notice.
- **Theme.** A request for code colors names a theme and the host reads only that installed theme's file. A theme change recolors code in place without reloading the view. A theme whose colors cannot be read (for example installed only locally while the workspace is remote, or malformed) falls back to approximate colors that still follow the theme. Semantic highlighting and `editor.tokenColorCustomizations` are not applied.
- **Output snapshots.** Output opened in an editor while a tool runs is a snapshot of what had arrived, not a live view. Images appear as text markers there; previews stay in the transcript.
- **Notices.** Messages that are not conversation turns appear as labeled cards named after their source: command output, an extension error, or a notification from a plugin or an omp warning or error. omp's informational status messages are not shown. A command's reply settles that command's prompt without affecting later messages.
- **Reminders and advice.** Reminders the CLI adds for the agent show as one generic collapsed card. Advisor advice shows as compact timeline events that start expanded at every severity, and the advisor's private reasoning and investigative tools never appear in the main timeline.
- **Summaries.** A compaction, a handoff and a summary of a branch the conversation left each show as one closed card named after what happened. omp's empty markers for discarded turns are not shown.
- **Skills.** A skill invocation stays visible as a user request but offers no branching, because omp stores it as a custom entry. It does not block later messages from being branchable.
- **Todo and Task cards.** Each successful Todo snapshot preserves the phases and statuses returned by that call, so earlier entries stay unchanged as work progresses. Task rows show their own status; an older launch snapshot cannot reset running work to pending. A row the CLI has registered opens that agent's view; an unregistered assignment is listed but cannot be opened. Agent progress stays on the Task call that launched it.
- **Edits.** An edit shows one section per file, because one call often changes several. A small edit starts with every diff open and a large one as a list of files, where a file that failed, fully or in part, starts open. The path opens the file at its first change. Until omp reports a file, the card lists the paths the call names. The old and the new lines are colored as separate texts, starting afresh after each gap, so a hunk that begins inside a long comment or string can show the wrong colors.
- **Streaming tools.** A running tool's output shows as it arrives; the preview scrolls, follows the newest line while running and returns to the start when it finishes. A manual expand or collapse is kept for the tool, during and after execution.

## Composer and palettes

The composer builds the prompt text. Everything it adds to a prompt is visible, editable text, and everything it needs from the editor comes from the host.

```mermaid
flowchart LR
    T[Typed text] --> D[Draft: local state]
    P["Palettes: / @ $ #"] -->|host query| H[Extension host]
    H -->|results| P
    P -->|insert reference or pick model| D
    D -->|Enter| Q{Turn running?}
    Q -->|no| S[Send intent]
    Q -->|yes| QU[Queue in host]
    QU -->|turn ended or promoted| S
```

| Trigger | Palette | Rule |
| --- | --- | --- |
| `/` | The CLI's commands | Opens at the start of the text or after whitespace, so a path stays text. A command runs only when it starts the message, where the palette lists every command; after other text it lists only skills, which omp also runs mid-message; after a leading command it does not open, because the rest is that command's arguments |
| `@` | Workspace paths | Opens where omp would read a file mention: start of text, or after whitespace, an opening bracket or a quote, so an email stays text. A file shows as a reference only after the host confirms it exists |
| `$` | Model picker | Same matching, starting row and thinking slider as the dock's model picker |
| `#` | Open issues and pull requests of the workspace's GitHub repository | Opens only at the start or after whitespace, so `C#` stays text. Inserts omp's own `pr://owner/repo/123` or `issue://owner/repo/123`, which omp reads directly and which keeps the kind. Data comes from the host (see [GitHub access](security.md#github-access)) |

- **Matching.** Palettes ignore case and separators and let typed characters match in order with gaps; exact matches rank before prefixes, contiguous matches and gapped matches, and smaller gaps rank higher. Model search also matches whole words in another order across one provider, name or id; a single term never combines fields, every term must match the same model, and models stay grouped by provider with the best match deciding a group's position.
- **Filtering.** The model picker and the `/`, `$` and `#` palettes share a column of icons, one per provider, command category or kind of issue and one for the saved model presets, with an icon only for groups that have a match for the typed text. The filter lasts until the list closes. A choice counts only while its icon shows, so it never hides the only matches; it counts again when its group matches again.
- **Model presets.** The CLI reports the saved presets and the active one with the session state, and its own command switches them; the extension never reads the CLI's configuration. The model picker and the `$` palette start on a preset only when the search or the filter leaves no model, because a switch can also change the preset new sessions start on.
- **Model roles.** The model picker shows the roles that omp's own picker gives each model, read again at each opening and never kept or worked out by the extension. A CLI that cannot name them still lists its models.
- **Opening.** The `@` and `#` palettes open before their data arrives. They show the previous list while the host loads a new one, which then replaces it. While no row matches yet, because there is no previous list or nothing in it fits the typed text, they show a loading notice. A list is not reused after the folders it came from change, the issue list not after the active file changes either, and a warning is never reused.
- **Escape leaves search mode** and removes its highlight even when the palette is empty, so text such as `$30` or `#fff` can be sent as written.
- **References.** The input and sent messages show confirmed files, issues, pull requests and the command omp will run as an icon and a short bold name in the text, with the written text as the tooltip. The icon tells the kind. Each family of commands has a theme color of its own, the same in the `/` palette. Issues and pull requests are always GitHub's green, whether they are open or not. This is only how they are drawn: the draft, the clipboard and omp always hold the written text. Only letters picked out of a single name are copied as shown. Issues and pull requests are recognized by their text and never looked up, so they work without GitHub access and in old chats. `owner/repo#123` stays text, because a line of a file, such as `src/app.ts#55`, is written the same way. In a sent message a file opens in the editor and an issue or pull request on GitHub, when the text names its repository. Files, issues and pull requests in code stay plain text, and messages sent to a subagent show no command.
- **Editing references.** In the input the caret and Backspace treat a finished reference as one character. It stays plain bold text while it is typed, because its name can still grow, and no palette opens right after one.
- **Who handles a command.** Commands the extension runs itself (`/new`, `/resume`, `/delete`, `/switch`, `/branch`, `/tree`, `/fork`, `/restart`, `/hotkeys`, `/btw`, and `/goal` alone) give way to a plugin, custom or file command with the same name, which goes to omp unchanged. Skills cannot clash, because omp lists them as `/skill:<name>`. Other terminal-only omp commands go to omp unchanged.
- **Queue.** A prompt submitted during a turn is queued in the host; it can be removed or promoted to steer, and an empty submit promotes the oldest. A builtin omp command is never queued and never stops the turn: it goes to the CLI at once and runs next to the turn, and a prompt it passes on to the model waits in omp's own queue. A queued prompt whose delivery times out is not sent again, because the CLI may still process the original; later prompts advance at later turn boundaries.
- **Steering in a loop.** The CLI reads an abort during a loop as "pause and forget the loop prompt", so only Stop aborts there. A steer joins the running turn instead of replacing it: it runs once and the loop keeps its prompt. A waiting or paused loop takes the next prompt that reaches the agent, so queued prompts wait, an empty submit promotes none of them, and the dock says so for as long as it applies.
- **Loop mode.** The Loop switch asks the host for a loop instead of sending a command, because the CLI's bare `/loop` also ends a loop that is on. The host sends it only while no loop is on and no earlier request is open. Each repetition and pause the CLI reports adds a divider to the transcript; the CLI's own messages say when a loop turns on or off. The CLI does not save repetitions and pauses, so a reloaded session has no dividers.
- **Pause.** A pause holds every agent of the CLI process before its next model call or tool, and the CLI does not say when all of them are on hold, so no text claims that work has stopped. The view shows only the pause the CLI reports. A held turn still counts as streaming: Stop stays available and ends the turn, but not the pause. The resume therefore has its own banner, apart from the activity row, in the main chat and in subagent views, and stays in reach while a request is open or no turn runs.
- **Goal mode.** The CLI decides whether a goal gets another turn, from a setting of its own that the chat view never reads or changes. A goal shows as waiting when it is active, the CLI says the session is settled and no loop is on. The CLI does not say why no turn follows, so the view gives no reason. Continue uses the CLI's own resume and adds no message. The CLI pauses a goal when its turn is aborted, so a steer joins the running turn, as in a loop. A completed or dropped goal is reported once and never as "no goal", so those two states count as none.
- **Goal dividers.** A goal that starts, pauses, resumes, reaches its budget or ends adds a divider like the ones of a loop. The CLI saves `/guided-goal` as its own interview instructions, so the transcript, the session tree and a restored draft show the command the user typed instead.
- **Context.** The active file is a candidate, never automatic context. Attached files go with the next non-command prompt and are then cleared. A slash command leaves them attached, unless it changes the session, which clears the draft. See [Context in prompts](editor-integration.md#context-in-prompts).
- **Recall.** In the main composer, Up on an empty draft walks the displayed transcript's sent messages, newest first; editing ends recall. Recall restores text only, removes appended file-attachment tags, keeps the latest occurrence of repeated text and does not open palettes.
- **Branch draft.** Branching puts the message back as a draft, replacing the current draft, and never sends it automatically.
- **Status line.** Statuses set by omp extensions show in the free space of the dock's control row, one entry per extension key, in the order the keys first arrived. The controls always keep their room: when the statuses do not fit, they move to their own line below the row. An update without text removes its entry; an empty text keeps it. The host removes terminal color codes. The entries belong to the omp process: they survive a session change and go away when the process exits or restarts.
- **Extension widgets.** A text widget set by an omp extension shows as a block above or below the composer, on the side the extension chose, one block per extension key. A long widget scrolls inside its block, and the blocks together never take the whole pane. A block that takes more than one row can be minimized to its first line with text; it stays minimized when its extension updates it, and opens again after a reload. The widgets stay on screen while a subagent is shown, because they belong to the extension and not to one conversation. An update without lines removes the widget. The host removes terminal color codes. As in the terminal, a new session or a session switch clears the widgets, except those the extension sets for the new session, while a fork or a rewind keeps them; they also go away when the omp process exits or restarts. The CLI sends only text widgets, so one drawn by a render function never reaches the chat.
- **Read-only states.** The input is read-only while a session change or rewind is prepared, while the connection is lost, and when a subagent no longer runs.

## View modes owned by the host

Some views replace or overlay the main conversation. The host owns which one is open, so a reload returns to the same place.

```mermaid
stateDiagram-v2
    [*] --> Main
    Main --> Subagent: open an agent row
    Subagent --> Subagent: open a nested agent
    Subagent --> Main: back, or Go to main chat
    Main --> SideQuestion: /btw
    SideQuestion --> Main: close, Escape, or click outside
```

**Subagent view.** It replaces the transcript with a subagent's own conversation (loading is described in [Subagent transcripts](sessions.md#subagent-transcripts)).

- The composer talks only to the subagent on screen, as its user. Everything typed, slash commands included, goes to it as text and never acts on the main session; the main agent does not see these messages. Stop and Escape cancel only that subagent. If omp refuses a message, for example because the subagent just finished, a warning names the agent and reason and includes the text, and no draft or transcript changes.
- A sent message waits in omp until the subagent takes it. The strip above the input shows what omp reports, read-only, and clears when the subagent ends because omp may drop a message it never took. omp reports the strip only when it changes.
- Attachments, pasted images, the main queue, modes and `$` are unavailable, because they belong to the main session. The `@` and `/` palettes stay. The provider, model and thinking level are shown, not changeable.
- When the main chat waits for an answer, the request stays answerable in place and a banner offers **Go to main chat**. The view never switches by itself.
- The dock shows the subagent's own skills, plan, direct children and usage. Only figures omp reports are shown. Branching is unavailable from subagent messages.

**Side questions.** A side question asks the model something over the session's context without waiting for the running agent. Its question and answer never enter the transcript.

- `/btw` is handled by the extension because omp offers it only in its terminal.
- Topics belong to the session. They are rebuilt from the saved history after a reload, and a session change closes the popup because omp cancels a running side question then. A popup the user closed stays closed.
- Side questions run one at a time. While any runs, Send is disabled in every topic; a failed request keeps the typed text and shows an error. They are unavailable while a subagent is on screen.
- The main draft and each topic keep separate drafts, so typed text never changes target. The main draft keeps its text, attachments and context while a topic is open. A topic draft is plain text: topics carry no attachments, images, context, palettes or history.
- The popup, the topic chip, the message box, Send or Stop and the side-questions button form one area. Focus, clicks, typing and Send inside it never close the popup.
- Stop and Escape are scoped. Main Stop shows only while no topic is open and never stops a side question. Escape inside the area first stops a running topic, then closes the popup (or only the picker while it is open over a topic), and never stops the main agent or a subagent. A click outside closes the popup and returns the composer to the main agent; a running answer keeps streaming.
- A failed save of a side question shows as an error, never in the transcript. A steering block inside an answer shows as plain text.

## Layout and focus

Each pane adapts to its available space, and each pane keeps its own focus, popovers and keyboard handling.

- Attachments wrap, the message box grows within a limit and then scrolls to keep new lines visible, and long code or tool output scrolls within its own area.
- **Folded composer.** In a pane that is not its tab's focused one, the composer folds to one line of its input and hides the suggested file, with the timing of the pane motion. The dock row stays, so each pane shows its model and can be stopped. The start of the draft, attachments, queue, context bar and activity row stay too, so folding never hides that something waits to be sent. A recording or an open popover keeps the composer whole. A press that focuses a pane opens its composer only after release, so what is pressed does not move away before the click lands.
- Dividers resize adjacent panes between 10% and 90% of their shared space; no minimum pane size is enforced. The view previews the drag, and the host stores the ratio when it ends (see [Tabs and panes](conversations.md#tabs-and-panes)).
- **Popovers** take focus when opened, and only one dock popover is open per pane. They stay within the pane that opened them, scroll when they need room, and overlap the pane if the space next to the control is too small instead of extending into a neighbour. They close on Escape, a click outside or focus moving away within their own pane; events in another pane leave them open. The skills, Todo and subagents popovers also close when another conversation opens.
- **Popup motion.** Popovers, palettes and hover cards slide out from under the control that opens them, and back when they close, with the timing of the pane motion. The popup itself closes at once; what slides back is a still copy that takes no focus or clicks and is hidden from screen readers. Reduced motion skips both.
- **Subagent motion.** A subagent's view slides in from the right once it is ready, and back out to the right, with the timing of the pane motion. The new view is live at once; the one being left is a still copy, as with popups. A popup that is open at that moment stays still in the copy instead of sliding away. It moves only when the user opens a subagent or goes back, never for a tab switch, a reload or a session change. Reduced motion skips it.
- **Focus restoration.** When VS Code returns keyboard focus to the chat, only the focused pane restores its last focused control, without changing the draft or caret selection. Another focused control or selected text is left unchanged. A form or request that holds focus when it closes returns focus to the composer, but focus the user has moved elsewhere is left alone.
- **Accessibility.** Each control announces its popover, model pickers expose the highlighted row to screen readers, and animations stop under reduced-motion and high-contrast preferences.

## Shortcut ownership

Keys are handled by two layers, and which layer owns a key decides whether the user can remap it.

| Layer | Owns | Remappable |
| --- | --- | --- |
| VS Code keybindings, guarded by context keys | Tab, pane, split and focus commands; add to chat; focus the composer; dictation; new session | Yes, as ordinary VS Code keybindings |
| Handlers inside the view | Enter, steer, newline, thinking cycling, history recall, Escape behaviour, palette and picker keys, popover keys | No |

- **Context keys.** The chat sets `omp.chatFocus` while any control in the chat view has focus and `omp.chatInputFocus` while the composer has it. Tab and pane shortcuts require `omp.chatFocus`, so elsewhere VS Code keeps its meaning for every key.
- **Focus inside the webview.** Pane and tab shortcuts work while any control inside the webview has focus, including the message box. On macOS, `Cmd`+arrow in the message box therefore moves pane focus instead of the caret; this is intended and can be remapped. The shortcuts stop when focus leaves the webview or the view closes.
- **User keybindings win.** Custom user keybindings take precedence over the extension's; a user who binds an editor tab command should restrict it to editor focus so it does not intercept chat shortcuts.
- **Last pane.** `omp.lastPane` is true while the chat shows a single tab with a single pane. A keybinding can use it to give `Cmd`/`Ctrl`+`W` another meaning there, such as `workbench.action.closeAuxiliaryBar` when `omp.chatFocus && omp.lastPane`.
- **Escape is layered.** The innermost open thing handles it first: an open search mode, then a popover or picker, then a running side question or turn. When idle it passes to VS Code. A form that another control already used Escape for, for example closing a picker, ending a rename or accepting an input-method candidate, does not see it. While an input method is composing, keys go to it and do not submit or cancel.

The full list of keys is in [Keyboard shortcuts](../reference/keyboard-shortcuts.md).
