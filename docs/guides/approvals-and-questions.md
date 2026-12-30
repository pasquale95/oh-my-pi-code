<!-- markdownlint-disable MD045 -->

# Approvals and questions

Sometimes the agent needs you: to approve a tool, or to answer a question. This guide shows what those requests look like in the chat and how to answer them.

## Table of contents <!-- omit in toc -->

- [Approve or deny a tool](#approve-or-deny-a-tool)
- [Answer the agent's questions](#answer-the-agents-questions)
  - [If you do not answer](#if-you-do-not-answer)

## Approve or deny a tool

![Approving a shell command the agent wants to run, then reading its result](../assets/videos/approve-tool.mp4)

When a tool needs approval, the agent waits for your choice. Your omp settings decide which tools ask. To change them, run **Open omp Settings** from the Command Palette or click **Agent settings** on the extension's settings page.

| You click | What happens |
| --- | --- |
| **Approve** (or **Approve Once**) | The tool runs and its card continues as normal. |
| **Deny** | The tool does not run. The card shows **Denied — not executed**. |
| An extra choice | Follow its label, for example to approve for the rest of the session. |
| The close button, or ++escape++ | Dismiss the request without choosing. A tool does not run. |

If several approvals are open, answer them in any order.

## Answer the agent's questions

![Answering a batch of questions from the agent and submitting them](../assets/videos/ask-questions.mp4)

When the agent asks several things at once, it shows a form above the message box. You can fill it in with the keyboard alone.

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    | Key | What it does |
    | --- | --- |
    | ++left++ / ++right++ | On an option, move to the previous or next question |
    | ++enter++ | On an option, pick it and go to the next question. On **Other**, open its text field. On a checkbox, tick or untick it |
    | ++enter++ | In a one-line answer, go to the next question |
    | ++cmd+enter++ | Submit the form |
    | ++esc++ | Cancel the form |

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    | Key | What it does |
    | --- | --- |
    | ++left++ / ++right++ | On an option, move to the previous or next question |
    | ++enter++ | On an option, pick it and go to the next question. On **Other**, open its text field. On a checkbox, tick or untick it |
    | ++enter++ | In a one-line answer, go to the next question |
    | ++ctrl+enter++ | Submit the form |
    | ++esc++ | Cancel the form |

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    | Key | What it does |
    | --- | --- |
    | ++left++ / ++right++ | On an option, move to the previous or next question |
    | ++enter++ | On an option, pick it and go to the next question. On **Other**, open its text field. On a checkbox, tick or untick it |
    | ++enter++ | In a one-line answer, go to the next question |
    | ++ctrl+enter++ | Submit the form |
    | ++esc++ | Cancel the form |

- ++enter++ in an answer never submits the form, so you cannot send it by accident.
- If the form has a countdown and it runs out, omp submits the form's defaults. The recap marks them.

### If you do not answer

Closing a request, stopping a turn or leaving a session can cancel open requests.

| What happens | Effect |
| --- | --- |
| You close a form or press Esc | The request is cancelled |
| omp cancels it, for example on a time limit | The request disappears from the chat |
| You stop the turn | Open questions and approvals are cancelled, and omp treats a cancelled approval as a denial |
| You start or switch a session | The open question is cancelled |
| You close the pane | Every open request in it is cancelled |
