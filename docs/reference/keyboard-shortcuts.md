<!-- markdownlint-disable MD045 -->

# Keyboard shortcuts

Look up the keys for moving between the editor and chat, sending or steering a message, and managing conversations. Choose your operating system where tabs are available, and check where focus needs to be before you press the shortcut.

## Table of contents <!-- omit in toc -->

- [Where shortcuts work](#where-shortcuts-work)
- [Open and focus](#open-and-focus)
- [Tabs and panes](#tabs-and-panes)
- [Chat input](#chat-input)
- [Triggers in the chat input](#triggers-in-the-chat-input)
- [Popups and pickers](#popups-and-pickers)
- [Change a shortcut](#change-a-shortcut)

## Where shortcuts work

Each shortcut works only in the place listed, so it does not clash with VS Code's own keys.

| Place | Meaning |
| --- | --- |
| Anywhere | Works whatever has focus. |
| Editor | Works while the cursor is in a text editor. |
| Chat view | Works while focus is anywhere inside the chat, including the input. |
| Chat input | Works while the cursor is in the message box. |

Tab and pane shortcuts need a trusted workspace. Run **Show Keyboard Shortcuts** from the Command Palette, or type `/hotkeys` in the chat input, to see the extension's keys in VS Code's shortcut list.

## Open and focus

![Adding a selection and a file from the editor to the message box](../assets/videos/editor-context.mp4)

These keys move you between the editor and the chat, and send editor content to the chat.

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    | Where | Shortcut | Effect |
    | --- | --- | --- |
    | Anywhere | ++cmd+esc++ | Focus the chat view. |
    | Editor | ++cmd+l++ | Add the selection to the chat, or the whole file if nothing is selected, then focus the input. |
    | Editor or chat view | ++cmd+i++ | Focus the chat input. |

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    | Where | Shortcut | Effect |
    | --- | --- | --- |
    | Anywhere | ++ctrl+alt+c++ | Focus the chat view. |
    | Editor | ++ctrl+l++ | Add the selection to the chat, or the whole file if nothing is selected, then focus the input. |
    | Editor or chat view | ++ctrl+i++ | Focus the chat input. |

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    | Where | Shortcut | Effect |
    | --- | --- | --- |
    | Anywhere | ++ctrl+alt+c++ | Focus the chat view. |
    | Editor | ++ctrl+l++ | Add the selection to the chat, or the whole file if nothing is selected, then focus the input. |
    | Editor or chat view | ++ctrl+i++ | Focus the chat input. |

## Tabs and panes

![Splitting a tab into panes, each with its own conversation](../assets/videos/panes.mp4)

These keys manage tabs and split panes. They work while focus is inside the chat view, and a pane or tab shortcut also works in the message box.

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    | Where | Shortcut | Effect |
    | --- | --- | --- |
    | Chat view | ++cmd+t++ | Open a new tab. |
    | Chat view | ++cmd+w++ | Close the focused pane. It asks first if the pane is busy. |
    | Chat view | ++cmd+d++ | Split the pane to the right. |
    | Chat view | ++cmd+shift+d++ | Split the pane down. |
    | Chat view | ++cmd+left++, ++cmd+right++, ++cmd+up++, ++cmd+down++ | Focus the pane in that direction. |
    | Chat view | ++ctrl+tab++ | Select the next tab. |
    | Chat view | ++ctrl+shift+tab++ | Select the previous tab. |

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    | Where | Shortcut | Effect |
    | --- | --- | --- |
    | Chat view | ++ctrl+t++ | Open a new tab. |
    | Chat view | ++ctrl+w++ | Close the focused pane. It asks first if the pane is busy. |
    | Chat view | ++ctrl+d++ | Split the pane to the right. |
    | Chat view | ++ctrl+shift+d++ | Split the pane down. |
    | Chat view | ++ctrl+alt+left++, ++ctrl+alt+right++, ++ctrl+alt+up++, ++ctrl+alt+down++ | Focus the pane in that direction. |
    | Chat view | ++ctrl+tab++ | Select the next tab. |
    | Chat view | ++ctrl+shift+tab++ | Select the previous tab. |

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    | Where | Shortcut | Effect |
    | --- | --- | --- |
    | Chat view | ++ctrl+t++ | Open a new tab. |
    | Chat view | ++ctrl+w++ | Close the focused pane. It asks first if the pane is busy. |
    | Chat view | ++ctrl+d++ | Split the pane to the right. |
    | Chat view | ++ctrl+shift+d++ | Split the pane down. |
    | Chat view | ++ctrl+alt+left++, ++ctrl+alt+right++, ++ctrl+alt+up++, ++ctrl+alt+down++ | Focus the pane in that direction. |
    | Chat view | ++ctrl+tab++ | Select the next tab. |
    | Chat view | ++ctrl+shift+tab++ | Select the previous tab. |

On macOS, holding ++cmd++ and pressing an arrow key in the message box moves focus between panes instead of jumping to the start or end of the line. You can [change the shortcut](#change-a-shortcut) if you prefer the editing behavior.

## Chat input

These keys work while the cursor is in the message box.

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    | Shortcut | Effect |
    | --- | --- |
    | ++enter++ | Send the message. While a turn runs, the message waits in the queue. |
    | ++cmd+enter++ | Steer the running turn with this message right away. |
    | ++shift+enter++ | Insert a new line, or continue a Markdown list. |
    | ++esc++ | Close an open ++slash++, ++at++, ++dollar++ or ++hash++ list. Otherwise stop the running turn. When nothing runs, the key goes to VS Code. |
    | ++up++ | In an empty input, bring back your last sent message. Press again for older ones. |
    | ++down++ | While browsing sent messages, show newer ones, then an empty input. |
    | ++cmd+l++ | Start a new session in the current pane. |
    | ++shift+tab++ | Cycle the thinking level through Off, Auto and the model's levels, keeping focus in the input. |
    | ++cmd+alt+v++ | In an empty input, start dictating. While omp records, stop. |

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    | Shortcut | Effect |
    | --- | --- |
    | ++enter++ | Send the message. While a turn runs, the message waits in the queue. |
    | ++ctrl+enter++ | Steer the running turn with this message right away. |
    | ++shift+enter++ | Insert a new line, or continue a Markdown list. |
    | ++esc++ | Close an open ++slash++, ++at++, ++dollar++ or ++hash++ list. Otherwise stop the running turn. When nothing runs, the key goes to VS Code. |
    | ++up++ | In an empty input, bring back your last sent message. Press again for older ones. |
    | ++down++ | While browsing sent messages, show newer ones, then an empty input. |
    | ++ctrl+l++ | Start a new session in the current pane. |
    | ++shift+tab++ | Cycle the thinking level through Off, Auto and the model's levels, keeping focus in the input. |
    | ++ctrl+alt+v++ | In an empty input, start dictating. While omp records, stop. |

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    | Shortcut | Effect |
    | --- | --- |
    | ++enter++ | Send the message. While a turn runs, the message waits in the queue. |
    | ++ctrl+enter++ | Steer the running turn with this message right away. |
    | ++shift+enter++ | Insert a new line, or continue a Markdown list. |
    | ++esc++ | Close an open ++slash++, ++at++, ++dollar++ or ++hash++ list. Otherwise stop the running turn. When nothing runs, the key goes to VS Code. |
    | ++up++ | In an empty input, bring back your last sent message. Press again for older ones. |
    | ++down++ | While browsing sent messages, show newer ones, then an empty input. |
    | ++ctrl+l++ | Start a new session in the current pane. |
    | ++shift+tab++ | Cycle the thinking level through Off, Auto and the model's levels, keeping focus in the input. |
    | ++ctrl+alt+v++ | In an empty input, start dictating. While omp records, stop. |

++shift+tab++ keeps focus in the message box even when the selected model has no thinking levels.

## Triggers in the chat input

![Opening the command, file and model menus from the message box](../assets/videos/chat-triggers.mp4)

Type one of these characters to open a list of choices. Use the arrow keys to move and ++enter++ or ++tab++ to accept.

| Type | What it opens | Where it opens |
| --- | --- | --- |
| ++slash++ | Commands and skills from `omp` | At the start of the text, or after a space (only skills after other text). |
| ++at++ | Files of the workspace | After a space or at the start of the text. |
| ++dollar++ | Model list | In the chat input. |
| ++hash++ | Open issues and pull requests of the GitHub repository | At the start of the text, or after a space. |

## Popups and pickers

Lists and popups open above the input and have their own keys.

| Where | Shortcut | Effect |
| --- | --- | --- |
| Header or dock popup | ++esc++ | Close the popup and return focus to its control. |
| Model or session picker | ++enter++ | Pick the highlighted entry and return to the input. |
| Model or session picker | ++tab++ | Move focus on without picking. |
| Side question popup | ++esc++ | Stop the side question if it is answering, otherwise close the popup. The main agent keeps running. |

## Change a shortcut

Shortcuts that run an Oh My Pi Code command are VS Code keybindings, so you can change them. Open **Preferences: Open Keyboard Shortcuts**, search for "Oh My Pi Code" and edit the entry. Keys the chat view handles itself, such as ++enter++, ++shift+tab++ and the popup keys, cannot be remapped.

When the chat shows a single tab with a single pane, you can give ++cmd+w++ (++ctrl+w++ on Windows and Linux) another meaning there. For example, bind it to `workbench.action.closeAuxiliaryBar` with the condition `omp.chatFocus && omp.lastPane`.
