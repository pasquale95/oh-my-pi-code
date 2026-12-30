<!-- markdownlint-disable MD045 -->

# Sessions

A session is a saved conversation you can reopen later. A session can be open in only one pane at a time.

Starting or switching a session clears that pane's draft, queue and open questions, and turns off its modes.

## Table of contents <!-- omit in toc -->

- [Start a new session](#start-a-new-session)
- [Switch to another session](#switch-to-another-session)
- [Rename a session](#rename-a-session)
- [Branch from a message](#branch-from-a-message)
- [Compact a session](#compact-a-session)
  - [Earlier history](#earlier-history)
- [Hand off a session](#hand-off-a-session)
- [Other session commands](#other-session-commands)

## Start a new session

Start a new session to begin a clean conversation in the current pane. The previous session stays in the session list.

![Starting a new session in the current pane](../assets/videos/new.mp4)

- Click **New session** in the pane header, type `/new`, or run **New Session** from the Command Palette.
- With the message box focused, use the shortcut below. In an editor, the same shortcut [adds context](editor-context.md#add-a-selection-or-file) instead.

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    | Key | What it does |
    | --- | --- |
    | ++cmd+l++ in the message box | New session |

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    | Key | What it does |
    | --- | --- |
    | ++ctrl+l++ in the message box | New session |

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    | Key | What it does |
    | --- | --- |
    | ++ctrl+l++ in the message box | New session |

## Switch to another session

![Opening the session list with /resume and switching to an earlier session](../assets/videos/resume.mp4)

Click **Switch session** in the pane header or type `/resume`. Search by title or first message, then click a result or press ++enter++. If the session is already open, the chat takes you to its pane.

If the saved model is no longer available, the session opens with the current model and shows a warning.

## Rename a session

Rename a session so it is easy to find in the list. Click the pencil icon (**Rename conversation**) next to the title in the pane header, type a new name, and press Enter. Press Escape to cancel.

## Branch from a message

![Branching from an earlier message with /branch, then switching branches with /tree](../assets/videos/branch-tree.mp4)

Branching goes back to an earlier message in the same session and lets you write it again. The messages after it are not deleted: they stay in the session as another branch.

- Hover over one of your messages and click **Branch from this message**. The conversation rewinds immediately and the message returns as a draft. Send it to start a new branch.
- Type `/branch` to pick one of your earlier messages, or use `/tree` to browse and switch branches.
- Wait for the current turn to finish before branching.
- Attached files are not restored with the draft.
- A branch summarized in the omp terminal, or left by the agent rewinding to a checkpoint, shows as a **Branch summarized** row when you reopen the session. Open it to read what happened on the branch left behind.

## Compact a session

Compact a long session to free context-window space. omp writes a summary of the conversation into the same session and keeps the most recent messages. To see how much context the model has left, look at the bar on the top edge of the message box and the percentage above it. Click the percentage to see what fills the context: the system prompt, tools, messages, thinking and tool output each have a color in the bar and a row with their tokens. Point at one to pick it out in both.

![Running /compact and seeing the conversation summarized](../assets/videos/compact.mp4)

- Type `/compact`, optionally followed by a mode and focus instructions, or run **Compact Session** from the Command Palette.
- When compaction finishes, open the **Context compacted** row to read the summary. omp may also compact automatically when context fills up.
- With automatic compaction on, two marks on the bar show where omp starts to prepare the summary and where it compacts. They follow your compaction settings and the model. The first mark is missing when omp does not prepare the summary ahead. Point at a mark to see what it means.

### Earlier history

After compaction or handoff, earlier messages are hidden, not deleted. Click **Show** at the top of the transcript to see them or **Hide** to collapse them again.

To keep earlier messages visible, turn off [**Collapse compacted history**](../reference/settings.md#chat). Messages removed with `/clear` cannot be shown this way.

## Hand off a session

Hand off asks the agent to write a handoff document for another instance of itself. Use it to continue a long job with a fresh context.

![Running /handoff and seeing the Handoff row appear](../assets/videos/handoff.mp4)

- Type `/handoff`, optionally followed by focus instructions, or run **Hand Off Session** from the Command Palette.
- Wait for the current reply to finish before starting a handoff. Open the **Handoff** row to read the document.
- Type `/handoff --local` to save a brief of the session to a file without calling a model. The session stays as it is, and the chat shows where omp saved the brief.

## Other session commands

These commands manage the session itself. The [slash commands reference](../reference/slash-commands.md#sessions) lists them with the other session commands.

| Command | What it does |
| --- | --- |
| `/clear` | Empties the conversation but keeps the session, its title and its model |
| `/fork` | Copies the whole session into a new one and switches to it, leaving the original untouched. Not available while a turn is running |
| `/delete` | Deletes the current session after you confirm and starts a new one. It cannot be undone |

- To delete another session, click the bin icon (**Delete session**) on its row in the session list. A session open in any pane cannot be deleted from the list.
