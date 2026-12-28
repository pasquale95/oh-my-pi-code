# Side questions

Ask a quick question about the session without interrupting the agent. This guide shows how to ask one, follow up, and come back to it later.

## Table of contents <!-- omit in toc -->

- [Ask a side question](#ask-a-side-question)

## Ask a side question

![Asking a side question with /btw, sending a follow-up, and reopening the topic from the dock](../assets/videos/btw.mp4)

A side question uses the session's context without interrupting the main agent. It does not appear in the main transcript.

- Type `/btw` and your question. The answer opens in a popup. While the **Side question** chip is visible, **Send** sends a follow-up to that topic, not to the main agent.
- Use **Stop** in the popup or press ++esc++ while it is answering to stop only the side question.
- Close the popup to return to your main draft. A running answer continues. Type `/btw` alone or click **Side questions** in the dock to reopen a topic.
- Side questions take text only, run one at a time and are unavailable in a subagent view.

<!-- RECORDING: btw-inject.mp4 | a side answer drafts a prompt for the agent; clicking Send to agent closes the popup and the prompt runs or queues on the main agent -->

An answer can also draft a prompt for the main agent, for example when you ask for a change or a correction to the current task. To stop these drafts, turn off omp's `btw.inject` setting.

- The prompt shows in a **Prompt for the agent** card under the latest answer. When your question is itself an instruction, the prompt is your question word for word.
- **Send to agent** closes the popup and sends the prompt like a typed message: at once when the agent is idle, queued while it works.
- Nothing reaches the main agent until you click **Send to agent**.
- A prompt that starts with `/` or names a `/skill:` shows without **Send to agent**, because omp would run it as a command.
