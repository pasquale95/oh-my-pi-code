<!-- markdownlint-disable MD045 -->

# Tabs and split panes

Use a new tab when you want a separate conversation you can switch back to later. Split a tab into panes when you want to see two conversations at once, for example to keep an implementation task visible while asking another agent to review the code.

## Table of contents <!-- omit in toc -->

- [Tabs](#tabs)
- [Split panes](#split-panes)
- [How tabs and panes fit together](#how-tabs-and-panes-fit-together)

## Tabs

![Opening a new tab and switching between tabs](../assets/videos/tabs.mp4)

Click **New tab** in the header or run **New Tab** from the Command Palette to start a separate conversation. Click a tab to switch to it, or use the shortcuts below.

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    | Key | What it does |
    | --- | --- |
    | ++cmd+t++ | New tab |
    | ++ctrl+tab++ | Next tab |
    | ++ctrl+shift+tab++ | Previous tab |

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    | Key | What it does |
    | --- | --- |
    | ++ctrl+t++ | New tab |
    | ++ctrl+tab++ | Next tab |
    | ++ctrl+shift+tab++ | Previous tab |

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    | Key | What it does |
    | --- | --- |
    | ++ctrl+t++ | New tab |
    | ++ctrl+tab++ | Next tab |
    | ++ctrl+shift+tab++ | Previous tab |

- Background tabs keep working while hidden, and each keeps its draft and scroll position.
- To close a tab with all its panes, click its close button or run **Close Tab**. Closing the last tab opens a fresh one.
- Closing stops the agent but keeps the session, so you can reopen it from the session list. If an agent is working or waiting for you, you confirm first.
- These keys work while the chat view has focus. Elsewhere VS Code keeps its normal meaning for every key. You can remap them in VS Code's Keyboard Shortcuts.

## Split panes

![Splitting a tab into panes, each with its own conversation](../assets/videos/panes.mp4)

Click **Split right** or **Split down** in the pane header to start a fresh conversation next to the current one. Click a pane or use the keyboard to focus it; a line under its title bar marks the focused pane. Shortcuts and Command Palette actions apply to the focused pane.

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    | Key | What it does |
    | --- | --- |
    | ++cmd+d++ | Split right |
    | ++cmd+shift+d++ | Split down |
    | ++cmd+left++ | Focus the pane on the left |
    | ++cmd+right++ | Focus the pane on the right |
    | ++cmd+up++ | Focus the pane above |
    | ++cmd+down++ | Focus the pane below |
    | ++cmd+w++ | Close the focused pane |

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    | Key | What it does |
    | --- | --- |
    | ++ctrl+d++ | Split right |
    | ++ctrl+shift+d++ | Split down |
    | ++ctrl+alt+left++ | Focus the pane on the left |
    | ++ctrl+alt+right++ | Focus the pane on the right |
    | ++ctrl+alt+up++ | Focus the pane above |
    | ++ctrl+alt+down++ | Focus the pane below |
    | ++ctrl+w++ | Close the focused pane |

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    | Key | What it does |
    | --- | --- |
    | ++ctrl+d++ | Split right |
    | ++ctrl+shift+d++ | Split down |
    | ++ctrl+alt+left++ | Focus the pane on the left |
    | ++ctrl+alt+right++ | Focus the pane on the right |
    | ++ctrl+alt+up++ | Focus the pane above |
    | ++ctrl+alt+down++ | Focus the pane below |
    | ++ctrl+w++ | Close the focused pane |

- Drag the divider between two panes to resize them.
- In the other panes, the message box shrinks to one line to leave more room for the chat. The controls below it, such as the model, stay in view, and so do the start of what you typed, the files you attached and your queued messages. It opens again when you focus its pane.
- When you close a pane, the pane next to it takes its space. Closing the only pane in a tab closes the tab.
- On macOS, ++cmd+left++ and ++cmd+right++ move between panes instead of moving the cursor to the start or end of the line. You can remap those shortcuts.

## How tabs and panes fit together

A tab holds one or more panes. Each pane has its own conversation, queue and approvals.

```mermaid
flowchart TD
    T[Tab] --> S[Split right]
    S --> A[Pane A]
    S --> D[Split down]
    D --> B[Pane B]
    D --> C[Pane C]
```

- A session can be open in only one pane at a time. If you open one that is already open, the chat takes you to its pane.
