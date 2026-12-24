# Goals

A goal is an objective the agent works toward over many turns, until it can show that the objective is met. This guide shows how to start a goal, let it run without you, and steer or stop it.

## Table of contents <!-- omit in toc -->

- [Start a goal](#start-a-goal)
- [Let the goal run by itself](#let-the-goal-run-by-itself)
- [Follow the goal](#follow-the-goal)
- [Set a token budget](#set-a-token-budget)
- [Send a message while it runs](#send-a-message-while-it-runs)
- [Pause or drop the goal](#pause-or-drop-the-goal)

## Start a goal

<!-- RECORDING: goal.mp4 | start /goal with a small objective, watch the tokens in the dock, open the popover, click Continue and see the goal complete -->

A session has one goal at a time. You can write the objective yourself or let the agent help you.

| Type | What it does |
| --- | --- |
| `/goal migrate all tests to Bun` | Starts the goal and its first turn |
| `/goal` | Opens a box for the objective, or the current goal if there is one |
| `/goal set <objective>` | Replaces the current goal |
| `/guided-goal improve the tests` | The agent asks you one question at a time, then writes the goal and starts it |

A good objective says how to check the result, such as "`bun test` passes and no file imports Jest". Before the agent completes the goal, omp tells it to check every part of the objective against the current files.

Goals and plan mode cannot be on at the same time.

## Let the goal run by itself

An omp setting decides whether a goal continues without you. By default, omp continues goals only in its terminal. In VS Code the agent then stops after each turn, and the goal shows **Waiting**. Click **Continue** in the **Goal** popover to run another turn.

To let goals continue by themselves in VS Code:

1. Run **Oh My Pi Code: Open omp Settings** from the Command Palette.
2. On the **Tasks** tab, find **Goal Continuation Modes**.
3. Add `rpc` to the list and keep `interactive`, which is the terminal.

Every turn uses tokens. A goal that continues by itself runs until it is complete, reaches its budget, makes no progress in a turn, or you stop it.

## Follow the goal

While the session has a goal, a **Goal** button appears in the dock. Click it to see the objective, the tokens used and the time spent.

| The button shows | Meaning |
| --- | --- |
| `40K` or `40K / 200K` | The goal is running, and used this many tokens, of its budget if it has one |
| **Waiting** | No other turn is coming. Click **Continue** in the popover to go on |
| **Paused** | The goal is stopped. Click **Resume** in the popover to go on |
| **Budget reached** | The goal used its token budget. Raise or clear the budget to go on |

Wave lines in the chat mark where the goal starts, pauses, resumes, reaches its budget, completes or is dropped. omp does not save these lines, so they are gone after you reload the window or reopen the session.

While a [loop](loops.md#follow-the-loop) is on, the loop decides the next turn, and the goal can go on when the loop ends.

## Set a token budget

A budget limits the tokens a goal can use. Open the **Goal** popover and change **Token budget** with the plus and minus buttons, or enter a number and press ++enter++. You can also type `/goal budget 200000`. To remove the limit, click the **×** in the field or type `/goal budget off`.

When the goal reaches its budget, omp tells the agent to finish its turn with a summary and what is left. The goal does not count as complete. You cannot change the budget of a paused goal, so resume it first.

## Send a message while it runs

Sending a message to the running agent does not stop the turn during a goal: the agent reads your message at its next step, and the goal goes on. Queued messages are sent when the turn ends.

## Pause or drop the goal

Pausing keeps the goal for later. Dropping it removes the goal from the session.

- **Pause now:** click **Stop** in the message box or press ++esc++. This stops the current turn too.
- **Pause after this turn:** click **Pause** in the **Goal** popover or type `/goal pause`.
- **Resume:** click **Resume** in the popover, and the agent goes on. Typing `/goal resume` makes the goal active again, but the next turn starts by itself only if you [let the goal run by itself](#let-the-goal-run-by-itself).
- **Drop:** click **Drop** in the popover or type `/goal drop`.

omp saves the goal with the session. After you reload the window or restart omp, the goal is paused until you resume it.
