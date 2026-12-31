# Settings

Use the extension settings to change how Oh My Pi Code starts, how the chat looks, and when it sends notifications. This reference lists each setting and its default, in the order the settings page shows them. Configure agent behavior, such as models and approval rules, in omp instead.

## Table of contents <!-- omit in toc -->

- [Where to change them](#where-to-change-them)
- [General](#general)
- [Chat](#chat)
- [Container](#container)
- [Agent settings live in omp](#agent-settings-live-in-omp)

## Where to change them

Two places edit the same values, so pick the one you like.

- **The extension's settings page.** Click the gear in a chat header, or run **Oh My Pi Code: Open Extension Settings**. It shows each setting with its current value, a marker when it differs from the default, and when a change takes effect.
- **VS Code's Settings.** Search for `omp.` in the Settings editor, or edit `settings.json` with the keys below.

Most settings apply at once. The ones that change how omp starts apply the next time omp starts: when you change them, the extension offers **Restart CLI** or **Later** and never restarts on its own.

## General

These settings decide how the extension launches omp, when it notifies you, and which language it speaks.

![The General page of the extension's settings](../assets/images/general-settings.png)

| Setting | Default | What it does |
| --- | --- | --- |
| **CLI path** | empty | Path to the omp CLI, or to a `cli.ts` source checkout run through Bun. A leading `~` is allowed. Empty means the extension looks for omp itself; when set, only this path is used. Applies on restart.<br>`omp.cliPath` |
| **Launch arguments** | `[]` | Extra flags passed to omp when it starts, unchanged. Set it in user or remote settings: workspace values are ignored, and it does not sync between machines. Applies on restart.<br>`omp.additionalArgs` |
| **Start automatically** | `true` | Start omp when the window opens. When off, start it with **Restart CLI**. Applies to the next window.<br>`omp.autoStart` |
| **Attention notifications** | `true` | Show a VS Code notification when omp needs an answer, an approval or other input and the chat is not visible. Its **View** button takes you to the request. The text never includes your prompt or the request.<br>`omp.notifications.enabled` |
| **Display language** | `auto` | Language of the chat and the extension's messages: `auto` follows VS Code, or pick `en`, `it`, `de`, `es`, `fr`, `ja`, `pt-br`, `ru` or `zh-cn`. Command titles and VS Code's Settings editor always follow VS Code's language.<br>`omp.language` |

## Chat

These settings change how the conversation looks and tune the message box. They apply to the open chat at once, and an entry you opened or closed by hand keeps your choice.

![Scrolling through the Chat page of the extension's settings](../assets/videos/chat-settings.mp4)

| Setting | Default | What it does |
| --- | --- | --- |
| **Density** | Comfortable | Spacing between entries: **Comfortable** or **Compact**.<br>`omp.transcript.density` |
| **Subagent sort order** | Default | Sort **Active** and **All** by task launch order (newest or oldest first) or by name. **Default** groups subagents by their position within each task, then by ID. Task cards keep their original order.<br>`omp.subagents.sortOrder` |
| **Collapse compacted history** | `true` | After a compaction or [handoff](../guides/sessions.md#hand-off-a-session), show only what omp still keeps and its summary. A control above them shows the earlier history.<br>`omp.transcript.collapseCompactedHistory` |
| **Show tips** | `true` | Show one tip about the extension on the start screen of a new session. The close button on the tip turns this off.<br>`omp.tips.enabled` |
| **Start thinking closed** | `false` | Show thinking blocks closed; open one to read it.<br>`omp.transcript.collapseThinking` |
| **Collapse long thinking** | `true` | Show long thinking in a short window with an expand button.<br>`omp.transcript.collapseLongThinking` |
| **Thinking preview lines** | `5` | Lines a collapsed thinking block shows.<br>`omp.transcript.thinkingPreviewLines` |
| **Collapse tool input** | `true` | Shorten a tool's input to a preview with an expand button.<br>`omp.transcript.collapseToolInput` |
| **Tool input preview lines** | `5` | Lines a collapsed tool input shows before it scrolls.<br>`omp.transcript.toolInputPreviewLines` |
| **Collapse tool output** | `true` | Shorten a tool's output to a preview with an expand button.<br>`omp.transcript.collapseToolOutput` |
| **Tool output preview lines** | `5` | Lines a collapsed tool output shows before it scrolls.<br>`omp.transcript.toolOutputPreviewLines` |
| **Auto-expand running tool output** | `false` | Expand tool output while the tool runs, then return to the normal preview.<br>`omp.transcript.autoExpandToolOutput` |
| **Result limit** | `500` | Most files offered when you type ++at++.<br>`omp.mentions.maxResults` |
| **Show status line** | `true` | Show the status messages that omp extensions display in the terminal, below the message box. Hover over a message to read text that does not fit.<br>`omp.statusLine.enabled` |
| **Show dictation** | `true` | Show the microphone button and the [dictation](../guides/dictation.md) shortcut while omp has dictation on.<br>`omp.dictation.enabled` |

## Container

These settings run omp in a Docker or Podman container, as the [container mode guide](../guides/container-mode.md) describes. They apply to user and remote settings only, except the project mounts, and they apply the next time omp starts.

![The Container page of the extension's settings](../assets/images/container-settings.png)

| Setting | Default | What it does |
| --- | --- | --- |
| **Run in a container** | `false` | Start new tabs in a container instead of on your machine. A tab can override it while its session is clean.<br>`omp.container.enabled` |
| **Container program** | `docker` | The container program: a name such as `podman`, or a path to it. A leading `~` is allowed.<br>`omp.container.runtime` |
| **Image** | empty | The image the container starts from. It must contain the omp CLI.<br>`omp.container.image` |
| **User mapping** | None | How the container's user maps to yours: **None** adds nothing, **Your user** runs as your user and group, **Keep user ID** keeps your user ID (Podman). The last two need an image that supports them.<br>`omp.container.userMapping` |
| **Global mounts** | `["~/.agents"]` | Files and folders mounted in every container. Each entry is `<path>` or `<path>:<flags>`, read-only unless flags say otherwise; if you add flags, include `ro` to keep it read-only.<br>`omp.container.globalMounts` |
| **Project mounts** | `[]` | Files and folders mounted in the containers of one workspace, in the same format. It belongs in workspace or folder settings; on the settings page it shows and saves the workspace value.<br>`omp.container.projectMounts` |
| **Relabel for SELinux** | `false` | Relabel the workspace and session folders for SELinux, so the container can use them. This changes their SELinux label on your machine.<br>`omp.container.selinuxRelabel` |
| **Use host credentials** | `false` | Let the container use the credentials stored on your machine. Tools in the container can then read, disable and overwrite every host credential, so enable it only for images you trust.<br>`omp.container.useHostCredentials` |

Nothing on this page is greyed out when **Run in a container** is off, because a tab can still start a container.

## Agent settings live in omp

Configure models, approval rules, tools, prompts and memory in omp.

- Run **Oh My Pi Code: Open omp Settings**, or use **Agent settings** on the extension's settings page, to open omp's own settings in a terminal.
- The [omp settings docs](https://omp.sh/docs/settings) list what you can change there.
- To see more detail in the extension's log, use VS Code's **Developer: Set Log Level** command, then **Oh My Pi Code: Show Logs**.
