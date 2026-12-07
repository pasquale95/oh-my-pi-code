<!-- markdownlint-disable MD045 -->

# Command Palette

Use the VS Code Command Palette to run Oh My Pi Code actions without looking for a button or remembering a shortcut. For example, you can focus the chat from the editor, pick a model, or open the logs. Use this reference to find the command name to search for.

## Table of contents <!-- omit in toc -->

- [Run a command](#run-a-command)
- [Chat](#chat)
- [Tabs and panes](#tabs-and-panes)
- [Sessions](#sessions)
- [Model and thinking](#model-and-thinking)
- [CLI](#cli)
- [Settings](#settings)

## Run a command

Open the Command Palette, then type "Oh My Pi Code" to list them all.

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    Press ++cmd+shift+p++.

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    Press ++ctrl+shift+p++.

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    Press ++ctrl+shift+p++.

All titles start with "Oh My Pi Code:". Commands that act on a conversation use the one that has focus. Some commands have a [keyboard shortcut](keyboard-shortcuts.md), and many also appear as buttons in the chat header.

## Chat

These commands open the chat and send editor content to it.

| Command | Identifier | What it does |
| --- | --- | --- |
| Focus Chat | `omp.chat.focus` | Open the chat view and give it focus. |
| Focus Chat Input | `omp.focusChatInput` | Put the cursor in the message box. |
| Add File to Chat | `omp.addFileToChat` | Attach the active file to the chat. |
| Add Selection to Chat | `omp.addSelectionToChat` | Add the selected text of the editor to the chat. |
| Add File or Selection to Chat | `omp.addToChat` | Add the selection, or the whole file when nothing is selected. |
| Request Workspace Trust | `omp.requestWorkspaceTrust` | Open VS Code's trust settings. The extension starts nothing in an untrusted workspace. |
| Abort | `omp.abort` | Stop the running turn. |
| Start or Stop Dictation | `omp.toggleDictation` | In an empty message box, start dictating; while omp records, stop. |
| Compact Session | `omp.compact` | Replace older messages with a summary to free context. |
| Hand Off Session | `omp.handoff` | Have the agent write a handoff document and continue from it. |
| Show Keyboard Shortcuts | `omp.showHotkeys` | Show the extension's keys in VS Code's shortcut list. |

## Tabs and panes

These commands manage the layout of conversations.

| Command | Identifier | What it does |
| --- | --- | --- |
| New Tab | `omp.newTab` | Open a new tab with a new conversation. |
| Close Tab | `omp.closeTab` | Close the selected tab and all its panes. |
| Next Tab | `omp.nextTab` | Select the next tab. |
| Previous Tab | `omp.previousTab` | Select the previous tab. |
| Split Right | `omp.splitRight` | Split the focused pane and start a new conversation to its right. |
| Split Down | `omp.splitDown` | Split the focused pane and start a new conversation below it. |
| Close Pane | `omp.closePane` | Close the focused pane. |
| Focus Pane Left | `omp.focusPaneLeft` | Move focus to the pane on the left. |
| Focus Pane Right | `omp.focusPaneRight` | Move focus to the pane on the right. |
| Focus Pane Up | `omp.focusPaneUp` | Move focus to the pane above. |
| Focus Pane Down | `omp.focusPaneDown` | Move focus to the pane below. |

## Sessions

These commands start, copy and remove saved sessions of the focused conversation.

| Command | Identifier | What it does |
| --- | --- | --- |
| New Session | `omp.newSession` | Start a new session in the focused pane. The old one stays in the session list. |
| Fork Session | `omp.forkSession` | Copy the whole session into a new one and switch to it. |
| Clear Conversation | `omp.clearContext` | Empty the conversation and keep the session. |
| Delete Session | `omp.deleteSession` | Delete the current session after you confirm. |

## Model and thinking

These commands change the model and how much the model thinks.

| Command | Identifier | What it does |
| --- | --- | --- |
| Pick Model | `omp.pickModel` | Choose the model for the conversation. |
| Pick Thinking Level | `omp.pickThinkingLevel` | Choose the thinking level from a list. |
| Increase Thinking Level | `omp.increaseThinkingLevel` | Raise the thinking level by one step. |
| Decrease Thinking Level | `omp.decreaseThinkingLevel` | Lower the thinking level by one step. |
| Toggle Auto Thinking | `omp.toggleAutoThinking` | Let `omp` pick the thinking level for each prompt, or turn that off. |

## CLI

These commands control the `omp` process and its output.

| Command | Identifier | What it does |
| --- | --- | --- |
| Restart CLI | `omp.restartCli` | Restart `omp` for the focused conversation and reopen its session. |
| Show Logs | `omp.showLogs` | Open the extension's output channel with the `omp` log. |
| Run omp in Terminal | `omp.runInTerminal` | Open a terminal in the conversation's working folder and run `omp`. |

## Settings

These commands open the two places where you change settings.

| Command | Identifier | What it does |
| --- | --- | --- |
| Open Extension Settings | `omp.openSettings` | Open the settings page of the extension. |
| Open omp Settings | `omp.openOmpSettings` | Open the `omp` settings screen in a terminal. Agent settings are changed there. |

See [Settings](settings.md) for what each place controls.
