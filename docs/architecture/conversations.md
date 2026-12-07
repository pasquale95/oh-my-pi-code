# Conversations and layout

The chat view runs independent omp conversations in tabs and split panes. The host owns the layout, focus and saved sessions; each pane keeps its own conversation.

For how tabs and panes are used, see [Tabs and split panes](../guides/tabs-and-panes.md).

## Table of contents <!-- omit in toc -->

- [Conversation and layout](#conversation-and-layout)
- [What a conversation owns](#what-a-conversation-owns)
- [Which conversation a command acts on](#which-conversation-a-command-acts-on)
- [Status dots](#status-dots)
- [Tabs and panes](#tabs-and-panes)
- [One session in one pane](#one-session-in-one-pane)
- [Saving and restoring](#saving-and-restoring)
- [Closed conversations stay quiet](#closed-conversations-stay-quiet)

## Conversation and layout

Two separate concepts keep the design simple: the conversation is what is isolated, and the layout is what is shown. A tab holds one conversation or a tree of split panes.

```mermaid
flowchart LR
    subgraph Host["Extension host"]
        L[Layout] --> R[Conversation registry]
        R --> C1[Conversation A]
        R --> C2[Conversation B]
    end
    subgraph View["Chat view"]
        S[Tab strip] --> V1[Conversation view A]
        S --> V2[Conversation view B]
    end
    C1 <-->|messages tagged with id A| V1
    C2 <-->|messages tagged with id B| V2
    L -->|layout| S
```

- **A conversation is the isolation unit.** Nothing a conversation does reaches another one: not its transcript, queue, approvals, working folder, notifications or log lines.
- **The layout is host state.** It holds the tabs, their pane trees, divider ratios, selected tab and the focused pane in each tab. The view sends split, close, focus and resize intents; the host changes the layout and sends the result back.
- **A conversation has a stable id**, created by the host and kept until its pane closes. It is not the omp session id, which changes on a new session, a switch or a fork.
- Every message between host and view names its conversation, so an update for one conversation never reaches another one's view.
- One chat view hosts all conversations. VS Code creates exactly one instance of a sidebar view, so the extension draws the tabs itself.

## What a conversation owns

Each conversation is a complete, separate copy of what a single chat used to be. The window shares only what is the same for everyone in it.

| Owned by each conversation | Shared by the window |
| --- | --- |
| The `omp` process, its connection and its session | The settings and the way the CLI is found |
| The working folder, chosen when the conversation is created | The active editor, its selection and diagnostics |
| The editor tools and `vscode://` reads, resolved against its own working folder | Editor output tabs opened from tool results |
| The transcript, queue, approvals, questions and draft | The editor theme and code highlighting |
| Notifications and their memory of seen requests | Whether the chat view is visible |
| The saved session file | |
| A log tag, the start of its id | |

- Output opened in an editor tab belongs to the window, not to a chat tab. Closing the conversation that produced it leaves that tab readable.
- Log lines carry the conversation tag, for example `[3f2a9c:rpc]`, so a line is traceable to one conversation. A line is logged when a conversation is created and when it is closed.

## Which conversation a command acts on

The window has one focused conversation: the pane last clicked or focused in the selected tab. Each tab remembers its focused pane. Every conversation command acts on an explicit conversation when it has one, and otherwise on the focused one.

| Trigger | Conversation |
| --- | --- |
| A button in the chat view | Its own conversation, always |
| Command Palette, keybinding or editor menu | The focused conversation |

- Commands that follow this rule: new session, pick model, pick thinking level, the thinking shortcuts, abort, compact, hand off, restart CLI, add file or selection to chat, focus chat input, and run omp in terminal (which opens in the focused conversation's working folder).
- Open settings and show logs belong to the window and ignore the focus.
- Restart CLI therefore restarts only one conversation. A change to the CLI launch settings is different: it offers to restart every conversation (see [Applying changes](../reference/settings.md#applying-changes)).

## Status dots

Every tab has a status dot that combines all its panes, so a request in an unfocused pane stays visible. The dot is always present, so the title never moves when the state changes.

| State | Dot |
| --- | --- |
| Idle: connected, nothing running | Green, steady |
| Running: a reply or tool is streaming, a compaction or handoff is in progress, or the conversation is still connecting | Blue, pulsing |
| Needs you: an approval, a question or an input request is waiting | Yellow, pulsing |
| Disconnected or error, including an untrusted workspace and a missing CLI | Red, steady |

- When several states apply, the most urgent wins: needs you, then error, then running, then idle.
- Each dot has an accessible label and a tooltip, and pulsing stops when the system asks for reduced motion.
- A tab follows only these few values. Streamed text in a background tab does not redraw the tab strip, and a hidden tab does no rendering work for it.
- While the chat view is visible, a request in a background tab shows through its dot, not a pop-up (see [Closed conversations stay quiet](#closed-conversations-stay-quiet)).

## Tabs and panes

Tabs and panes change the layout, never the conversations they hold. The strip shows from two tabs on.

```mermaid
stateDiagram-v2
    [*] --> OneTab: first conversation
    OneTab --> Several: New tab
    Several --> Several: New tab, select, close one of several
    Several --> OneTab: close down to one
    OneTab --> OneTab: close the last tab, a fresh tab replaces it
```

A split divides one pane into two, side by side or one above the other. Either child can be split again, with no pane-count or minimum-size limit.

```mermaid
flowchart TD
    T[Tab] --> S[Split right]
    S --> A[Conversation A]
    S --> D[Split down]
    D --> B[Conversation B]
    D --> C[Conversation C]
```

| Action | Behaviour |
| --- | --- |
| New tab | Adds a conversation at the end, selects it and always starts its `omp` process, whatever the automatic startup setting |
| Switch tab | Shows state already in memory and reads nothing from disk. Drafts and open disclosures stay as they were, and background tabs keep streaming |
| Close tab | Closes every pane in it, stops their `omp` processes and keeps their session files |
| Close pane | Stops its process and replaces its parent split with the sibling. Closing the only pane closes its tab |
| Select after close | Closing the selected tab selects the one to its right, or to its left if it was last. Closing another tab keeps the selection |
| Last tab closed | A fresh tab opens in its place, so the view is never empty |
| Split right or down | Keeps the original pane first and opens and focuses a fresh conversation in the second half. It inherits the source pane's working folder and starts a new omp session immediately |
| Drag a divider | Resizes live, stops at 10% and 90%, and saves the ratio when dragging ends |
| Move focus | Follows the tree in the chosen direction, crossing the nearest matching split and returning to the last-focused pane on the other side (or the nearest pane). Does nothing at the edge |

- **Confirm before closing.** Closing a pane asks first when it needs you or is working. Closing a tab asks once if any pane needs you or is working. Cancelling keeps every affected pane. Idle, disconnected and still-connecting panes close without asking.
- **Pane isolation.** Splitting, resizing and closing another pane preserve surviving panes' drafts and open disclosures. Escape, popover dismissal and focus restoration stay within their pane, and a click in another pane does not dismiss this pane's popover. Page-level events without a pane target act only in the focused pane.
- **Shortcuts** work only while the chat view has focus; elsewhere VS Code keeps its meaning for every key. All are remappable (see [Shortcut ownership](chat-view.md#shortcut-ownership)).

## One session in one pane

A session file is open in at most one pane in the window, so two `omp` processes never drive the same session. The rule is checked before the CLI is asked to switch, and a session that another pane is still switching to counts as open there.

- Opening an already-open session selects its tab and focuses its pane, including another pane in the current tab.
- Choosing a session in the picker switches the current pane unless another pane already holds it; **Open in new tab** puts it in a new tab instead.
- **New session** replaces the current pane's session and leaves the previous one in the session list. A new tab and a split start separate conversations.

## Saving and restoring

The workspace remembers the layout and each conversation's session file, so a reload brings the tabs and panes back.

```mermaid
flowchart LR
    A[Window opens] --> B[Read the saved layout]
    B --> C[Recreate each conversation with its saved id]
    C --> D[Resume each saved session file]
    D --> E[Select the saved tab]
```

| Rule | Detail |
| --- | --- |
| What is saved | Tab order, selected tab, pane trees, split directions, divider ratios, each tab's focused pane, and each conversation's session. Drafts, transcripts and pending requests are not saved; the CLI owns the conversations on disk |
| Records never collide | Each conversation records only its own session, and the record is always rewritten whole |
| Automatic startup | Applies to every restored pane. With it off, each waits for **Restart CLI**. New tabs and splits opened later always start at once |
| Invalid layout | A malformed or empty record, a duplicate tab or conversation, an incomplete split, or a ratio outside zero to one discards the layout and opens one fresh tab |
| Missing references | A missing selected tab falls back to the first tab; a missing focused pane falls back to that tab's first pane |
| Same session twice | If several panes name the same session file, only the first resumes it; the others start fresh |
| Unreadable session | A missing or unreadable saved session starts fresh with a warning (see [Restoring the transcript](sessions.md#restoring-the-transcript)) |

## Closed conversations stay quiet

A conversation that no longer exists never shows a pop-up. Closing a pane or tab fails commands still in flight in its conversations, and that failure is not a message for the user.

- Failures of compact, hand-off, branch and subagent actions check that their conversation is still open before they show anything. The same check applies to failures that follow a restart of the CLI.
- Attention notifications belong to one conversation. They never repeat for a request already seen, and their **View** action selects that conversation's tab and focuses its pane before showing the request.
