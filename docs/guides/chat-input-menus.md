# Chat input menus

Find commands, add files or GitHub references to a message, and switch models without leaving the chat.

## Table of contents <!-- omit in toc -->

- [Commands, files, models, and issues](#commands-files-models-and-issues)

## Commands, files, models, and issues

Type one of these characters in the message box to open a menu. Start typing to filter the list. Use the arrow keys to move and press ++enter++ or ++tab++ to select. Press ++esc++ to close the menu without losing what you typed.

![Opening the command, file and model menus from the message box](../assets/videos/chat-triggers.mp4)

| Type | Opens |
| --- | --- |
| ++slash++ | [Commands and skills](../reference/slash-commands.md). After other text, only skills appear. |
| ++at++ | Workspace files. Select a file to add it to the message. |
| ++dollar++ | Models and saved model presets. Select one to switch to it, or [set its thinking level](models-and-thinking.md#pick-a-model-and-thinking-level) with the slider. |
| ++hash++ | Open GitHub issues and pull requests for the workspace repository (requires VS Code signed-in in github.com) |

The icons on the left of a menu filter it: presets and providers for models, categories for commands, and pull requests or issues. Click one or more to see only those, and click again to turn them off. While you type, only the icons with a match show. The filter ends when the menu closes.

Files, issues, pull requests, commands and skills show in your message as an icon and a short name in bold. Each kind has its own icon. Each family of commands also has its own color, in the `/` menu and in your message: omp commands, custom commands, project commands, MCP prompts, skills and extensions. Issues and pull requests are always green, also when they are closed. Point at one in a sent message to see its full path or address, and click a file, issue or pull request to open it. In the message box, ++backspace++ removes one as a whole.
