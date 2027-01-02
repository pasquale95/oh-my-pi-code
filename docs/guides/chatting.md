<!-- markdownlint-disable MD045 -->

# Chatting with the agent

Learn how to open the chat, send a message, and change direction while the agent is working.

## Table of contents <!-- omit in toc -->

- [Send a message](#send-a-message)
- [While the agent is working](#while-the-agent-is-working)
- [Stop or pause](#stop-or-pause)
- [Follow the agent's work](#follow-the-agents-work)

## Send a message

In a trusted workspace, click the **Oh My Pi Code** icon in the Activity Bar, or the same icon at the top right of any open editor, to open the chat.

Type in the message box and press ++enter++ to send, or press ++shift+enter++ to add a new line. Use the shortcuts below or run **Focus Chat Input** or **Focus Chat** from the Command Palette.

Try this prompt in an open project:

```text
Explain what this project does and list its main folders.
```

![Sending the example prompt and reading the agent's reply](../assets/videos/send-message.mp4)

Scroll up to pause automatic scrolling. Sending a message takes you back to the bottom.

In an empty message box, press ++up++ for earlier messages or ++down++ to move back toward the newest one. This restores the text, not attached files. To copy a message or code block from the chat, hover over it to find the copy button.

Send only `.` or `c` to let the agent continue where it stopped, without a new message. If the agent is working, it stops the current turn and continues from there. Queued messages wait for the continued turn. To change or turn off these shortcuts, use **Continue Shortcuts** in omp's `/settings`.

If the message box does not appear, see [Troubleshooting](../reference/troubleshooting.md#the-chat-shows-a-setup-screen).

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    | Key | What it does |
    | --- | --- |
    | ++cmd+i++ | Focus the message box |
    | ++cmd+escape++ | Focus the chat view |

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    | Key | What it does |
    | --- | --- |
    | ++ctrl+i++ | Focus the message box |
    | ++ctrl+alt+c++ | Focus the chat view |

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    | Key | What it does |
    | --- | --- |
    | ++ctrl+i++ | Focus the message box |
    | ++ctrl+alt+c++ | Focus the chat view |

## While the agent is working

![Queueing a follow-up while the agent works, then steering the running turn](../assets/videos/queue-steer.mp4)

Queue a follow-up, send it to the agent right away, or stop the current turn.

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    | Key | What it does |
    | --- | --- |
    | ++enter++ | Queue the message for after the current turn |
    | ++cmd+enter++ | Send the message to the running agent now |
    | ++enter++ in an empty message box | Send the oldest queued message now |
    | ++shift+enter++ | Insert a new line |
    | ++esc++ | Stop the current turn |

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    | Key | What it does |
    | --- | --- |
    | ++enter++ | Queue the message for after the current turn |
    | ++ctrl+enter++ | Send the message to the running agent now |
    | ++enter++ in an empty message box | Send the oldest queued message now |
    | ++shift+enter++ | Insert a new line |
    | ++esc++ | Stop the current turn |

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    | Key | What it does |
    | --- | --- |
    | ++enter++ | Queue the message for after the current turn |
    | ++ctrl+enter++ | Send the message to the running agent now |
    | ++enter++ in an empty message box | Send the oldest queued message now |
    | ++shift+enter++ | Insert a new line |
    | ++esc++ | Stop the current turn |

- On a queued message, click **Steer now** to send it right away or **Remove from queue** to discard it. Click **Stop** to end the current turn.
- During a [loop](loops.md#send-a-message-while-it-runs) or a [goal](goals.md#send-a-message-while-it-runs), a message you send to the running agent does not stop the current turn.
- Queued messages appear above the message box. If one times out, it is not retried automatically.
- If a search list is open, ++esc++ closes the list first.

## Stop or pause

Stop when the work goes wrong. Pause when the work is fine but you want it to wait, for example to review the changes so far.

<!-- RECORDING: pause.mp4 | Type /pause while the agent runs a command with a subagent open in the list, show the paused banner, then click Resume -->

| | Stop | Pause |
| --- | --- | --- |
| How | Click **Stop** or press ++esc++ | Type `/pause` |
| The step in progress | Is cut off | Runs to its end |
| The turn | Ends | Stays open and waits |
| Who it affects | The agent on screen | The main agent, its subagents and its advisors. Other chats keep working |
| Queued messages | The next one is sent, except in a loop | Wait until you resume |
| To go on | Send a message, or `.` or `c` | Click **Resume** in the banner, or type `/pause` again |

- You can stop a paused turn. The pause stays on, so the next message waits until you resume.
- Type `/pause` in the main chat. In a subagent's view it goes to the subagent as text, but **Resume** works there too.
- A pause ends when omp restarts.
- Side questions with `/btw` still get an answer during a pause.

## Follow the agent's work

The chat groups what the agent does between two answers, so the conversation stays readable and the details stay one click away.

![A running turn folding its steps into lines, then opening the counter and one step](../assets/videos/agent-work.mp4)

- The line above the message box says what the agent is doing right now and for how long, wherever you scroll. It also tells you when omp waits for your approval, compacts the context or waits for an advisor.
- Once the agent answers, a line such as **Worked for 1m12s** under the steps shows how long they took.
- Each step is one line with its tool's icon. Click a line or its icon to see the tool's input and output. Long input and output scroll inside the card, and a button at the top right shows them in full. An icon that moves between two colors means the step is running, a green icon means it succeeded, a red one means it failed, and a yellow one means it waits for you.
- An edit shows each file it changed, with the lines added and removed. With up to three files the changes show right away; with more you get a list, and a click on a file shows its changes. Click a path to open the file in the editor.
- A command that goes to the background keeps its step running, and its output keeps arriving, until the command ends. While the agent waits for the command it just started, that step stays open. A wait for something else is a step named after the job, or a list when there are several.
- The newest step shows its whole card until the next one arrives. Tools that run at the same time all stay open, and each one closes when it ends. Steps that wait for your approval or answer, and running subagents, always stay open.
- A long run shows its last steps and a counter such as **+14** for the older ones. A step that is still running never goes behind the counter. Click the counter to show them all, and again to fold them.
- Point at the answer that ends a turn to see what the whole turn took: its time, tokens and cost. Tokens read from the cache are not counted, as in the omp terminal.
- Thinking shows next to its own icon, with a dot for each new thought. A long block fades where it hides text: scroll inside it, or use the button at its top right to see it all. Click the icon to close it, and again to open it in full.
