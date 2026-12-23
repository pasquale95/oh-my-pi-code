# Loops

A loop sends the same prompt again after every turn, so the agent keeps working on a task without you. This guide shows how to start a loop, limit it and stop it.

## Table of contents <!-- omit in toc -->

- [Start a loop](#start-a-loop)
- [Follow the loop](#follow-the-loop)
- [Send a message while it runs](#send-a-message-while-it-runs)
- [Pause or end the loop](#pause-or-end-the-loop)

## Start a loop

<!-- RECORDING: loop.mp4 | start /loop 5 --until with a failing test, watch the count in the dock, open the popover and end the loop -->

Type `/loop` with a limit, a condition and a prompt. Every part is optional.

| Example | What it does |
| --- | --- |
| `/loop 10 fix the next lint error` | Repeats the prompt up to 10 times |
| `/loop 30m improve the test coverage` | Repeats the prompt for 30 minutes |
| `/loop 20 --until 'bun test' fix the failing tests` | Repeats the prompt until the command succeeds, up to 20 times |
| `/loop --while 'git diff --quiet' look for bugs` | Repeats the prompt while the command succeeds |
| `/loop` | Turns the loop on and repeats the next prompt you send |

You can also turn on **Loop** in the modes control of the dock. It does the same as `/loop` alone: the loop has no limit, and the next prompt you send is the one that repeats.

The first run does not count as a repetition, so `/loop 10` runs the prompt once and then repeats it up to 10 times.

Every repetition uses tokens. A loop without a limit or a condition repeats until you stop it.

## Follow the loop

Wave lines in the chat mark where the loop repeats and pauses. Each repetition shows its number. omp does not save these lines, so they are gone after you reload the window or reopen the session. A message from omp says when the loop turns on or off, and why it ended.

While a loop is on, the modes control shows the loop icon, and a **Loop** button appears in the dock. Click it to see the limit, how much of it is left, and the condition.

| The button shows | Meaning |
| --- | --- |
| `3/10` | 3 of 10 repetitions are left |
| `1m30s` | 1 minute and 30 seconds are left |
| `∞` | The loop has no limit |
| `needs prompt` | The loop has no prompt yet, or it is paused. The next prompt you send repeats |

omp reads the limit and the condition only when the loop starts. To change them, end the loop and start a new one.

## Send a message while it runs

A message you send during a loop runs once, and the loop keeps its own prompt. Steering does not stop the current turn during a loop: the agent reads your message at its next step.

To replace the prompt that repeats, type `/loop` followed by the new prompt.

## Pause or end the loop

Stopping the turn pauses the loop. Ending the loop turns it off.

- **Pause:** click **Stop** in the message box or press ++esc++. This stops the current turn. An error from the model provider also pauses the loop.
- **End:** click **End loop** in the **Loop** popover, turn off **Loop** in the modes control, or type `/loop off`. The current turn still finishes.

omp forgets the prompt of a paused loop. The next prompt you send becomes the new loop prompt and starts the loop again, with the count or time that is left. A time limit keeps running during the pause. Sending only `.` or `c` continues the stopped turn, but does not start the loop again.

Queued messages wait while the loop needs a prompt. They are sent after your next prompt, or when you end the loop. To send one of them now, click **Use as loop prompt** next to it.

The loop also ends when it reaches its limit, when its condition says so, or when you switch to another session.
