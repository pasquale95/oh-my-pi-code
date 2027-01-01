# Subagents

The agent can hand parts of a job to helper agents called subagents. This guide shows how to follow a subagent, talk to it, and get back to the main chat.

## Table of contents <!-- omit in toc -->

- [Open a subagent](#open-a-subagent)
- [Talk to a subagent](#talk-to-a-subagent)

## Open a subagent

![Running subagents, opening one from the Subagents list, and going back to the main chat](../assets/videos/subagents.mp4)

Find subagents in Task cards in the transcript, or click **Subagents** in the dock. **Active** lists those still working or waiting; **All** includes finished subagents.

The newest tasks come first, so a recently launched subagent is near the top of **All** even after it finishes. To show the oldest tasks first or sort by name, change **Subagent sort order** in **Chat** settings. Subagents launched together stay in their original order. Finishing a task does not move it up the list. If the original task is missing from the conversation history, its subagents appear last in either launch order. Subagents that the agent starts from code it runs have no task in the history, so their position is a best effort based on when the extension first saw them.

Click a subagent to read its conversation while the main agent keeps working. To return, use the back arrow. If you open a nested subagent, the arrow goes back one level at a time.

```mermaid
flowchart LR
    M[Main chat] -->|click an agent row| S[Subagent view]
    S -->|click a nested agent row| N[Nested subagent view]
    N -->|back arrow| S
    S -->|back arrow| M
```

## Talk to a subagent

The message box in a subagent view talks to that subagent, not to the main agent. Use it to give a running subagent a hint or to stop it.

- Press ++enter++ to send a hint. It waits until the subagent can read it and cannot be removed once sent.
- Click **Stop** or press ++esc++ to stop only that subagent.
- You cannot send more messages after the subagent finishes. Attachments, model changes and modes are unavailable in its view.
