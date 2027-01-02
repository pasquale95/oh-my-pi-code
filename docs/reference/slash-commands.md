# Slash commands

Type ++slash++ in the message box to run a command instead of asking the agent. This reference lists every command the chat offers, grouped by what it is for.

## Table of contents <!-- omit in toc -->

- [Run a command](#run-a-command)
- [Sessions](#sessions)
- [Context](#context)
- [Models and modes](#models-and-modes)
- [Tools and workspace](#tools-and-workspace)
- [Plugins](#plugins)
- [Help](#help)
- [Skills and your own commands](#skills-and-your-own-commands)

## Run a command

![Opening the command menu, filtering it and picking a skill](../assets/videos/slash-commands.mp4)

Type ++slash++ and a few letters to filter the menu. Press ++enter++ or ++tab++ to put the command in the message box, add any text it takes, then press ++enter++ again to run it. Text in brackets below is optional, text in angle brackets is required.

A command that prints a result shows it in the transcript as a **Command output** row.

## Sessions

These commands start, switch, copy and manage saved conversations.

| Command | What it does |
| --- | --- |
| `/new` | Start a new session in the pane. The previous one stays in the session list |
| `/clear` | Empty the conversation and keep the session, its title and its model |
| `/resume` | Open the session list to switch to an earlier session |
| `/fork` | Copy the whole session into a new one and switch to it |
| `/branch` | Rewind to one of your earlier messages and write it again |
| `/tree` | Move between the branches of the session |
| `/rename [title]` | Rename the session. Without a title, omp generates one |
| `/delete` | Delete the current session after you confirm, then start a new one. It cannot be undone |
| `/pin [session id]` | Pin a session at the top of the session list |
| `/unpin [session id]` | Unpin a session |
| `/session` | Show or configure the current session: `info`, `delete`, `pin` or `unpin` |
| `/move [path]` | Move the session to a different folder |
| `/wt [branch]` | Move the session into a new git worktree, changes included |
| `/export [path]` | Export the session to an HTML file |
| `/share` | Share the session through an encrypted link |
| `/dump` | Return the full transcript as plain text. Add `anon` to anonymize it |

- `/fork`, `/branch` and `/tree` are unavailable while a turn is running.
- In `/tree`, press ++enter++ on a message to rewind there, or on a folded branch to switch to its end. ++right++ unfolds a branch, ++left++ folds it, and typing filters every branch.

`/clear` and `/new` both give you an empty conversation. They differ in what stays behind.

| | `/clear` | `/new` |
| --- | --- | --- |
| Session | The same one | A new one |
| Title and model | Kept | New title, same model |
| Thinking level | Kept | Back to the configured default |
| Old conversation | Dropped from the context | Stays in its own session |

## Context

These commands free context space or show how much the conversation uses.

| Command | What it does |
| --- | --- |
| `/compact [focus]` | Summarize earlier messages to free context |
| `/handoff [focus]` | Have the agent write a handoff document and continue from it with a fresh context. `/handoff --local` saves a brief to a file instead, without a model and without changing the session |
| `/shake` | Remove heavy content from the context. Add `images` or `thinking` to pick what |
| `/context` | Show context usage |
| `/usage` | Show token usage |
| `/retry` | Retry the last failed turn |
| `/fresh` | Reset the provider's stream state without changing the transcript |
| `/reload` | Reload omp extensions, prompt files, rules, skills, agents, commands, plugins and MCP and apply them now, which may break the prompt cache once. While the agent works, the reload waits until it yields. Add `keep` to keep the prompt cache, or `tree` to include live subagents. `/refresh` is an alias |

## Models and modes

These commands change the model, its effort and the modes of the session.

| Command | What it does |
| --- | --- |
| `/switch` | Open the model list, like ++dollar++ |
| `/model` | Show the current model |
| `/effort [level]` | Show or set the thinking level |
| `/plan [on, off or task]` | Turn plan mode on or off. With a task, turn it on and plan that task |
| `/loop [limit] [condition] [prompt]` | Repeat a prompt after every turn. `/loop off` ends the loop. See [Loops](../guides/loops.md#start-a-loop) |
| `/goal [objective]` | Work toward an objective over many turns. Alone, open the goal, or start one. `/goal` also takes `set`, `show`, `budget`, `pause`, `resume` and `drop`. See [Goals](../guides/goals.md#start-a-goal) |
| `/guided-goal [idea]` | Have the agent ask you questions, then write and start the goal |
| `/fast` | Turn fast service on or off |
| `/ultrafast` | Turn Ultrafast service on or off, on supported OpenAI models |
| `/slow` | Turn slow mode on or off: a cheaper, lower-priority service tier |
| `/advisor` | Turn the advisor model on or off |
| `/extended-context` | Turn extended context on or off for this session |
| `/computer` | Turn computer use on or off for this session |
| `/modelpreset` | Manage model presets: `list`, `save`, `switch`, `clear` or `delete` |
| `/sampling [parameter] [value]` | Show or set sampling overrides for this session |
| `/dose [preset or neurons]` | Adjust single neurons of the model for this session, on models that support it. `/dose off` stops |
| `/prewalk` | Arm, restart or cancel prewalk |
| `/skillful` | Turn the skill listing on or off |

## Tools and workspace

These commands control the agent's tools and the folders it works in.

| Command | What it does |
| --- | --- |
| `/tools` | Show the available tools |
| `/force <tool> [prompt]` | Make the next turn use a specific tool |
| `/text-tools [on, off, reset or status]` | Allow or refuse tool calls that the current model writes as plain text. `on` is dangerous: a file or web page the model reads can then make it run tools |
| `/jobs` | Show background jobs, or stop one |
| `/todo` | Manage the todo list |
| `/commit [instructions]` | Commit only the changes this agent and its subagents made |
| `/add-dir <path>` | Add a folder to the session's workspace |
| `/remove-dir <path>` | Remove a folder from the session's workspace |
| `/dirs` | List the session's workspace folders |
| `/mcp` | Manage MCP servers |
| `/ssh` | Manage SSH connections |
| `/memory` | Manage memory |
| `/browser` | Switch the agent's browser between `headless` and `visible` |
| `/forget-approvals` | Forget the file and folder approvals that **Ask and remember** recorded |
| `/security` | Plan, run and compare security scans |
| `/ratchet [flow and goal]` | Build an evaluation for an LLM flow, then improve it unattended |

## Plugins

These commands install and manage plugins. `/reload keep` reloads them without breaking the prompt cache.

| Command | What it does |
| --- | --- |
| `/plugins` | Manage plugins: `list`, `enable` or `disable` |
| `/marketplace` | Manage plugins from marketplaces |

## Help

These commands ask a quick question, pause or recover omp, or show information about it.

| Command | What it does |
| --- | --- |
| `/btw [question]` | Ask a side question without interrupting the agent. Without a question, list the topics |
| `/pause` | Pause the main agent, its subagents and its advisors before their next step. Run it again to resume. See [Stop or pause](../guides/chatting.md#stop-or-pause) |
| `/restart` | Restart omp and reopen the session. Interrupted or queued messages are not sent again |
| `/hotkeys` | Show the extension's keyboard shortcuts |
| `/changelog` | Show omp's changelog |
| `/stats` | Launch the local stats dashboard |
| `/trace` | Open this session's trace in the stats dashboard |

When omp has stopped, the message box is read-only and `/restart` cannot run. Click **Restart omp** in the banner or run **Restart CLI** from the Command Palette instead.

## Skills and your own commands

The menu also lists commands that come from your omp setup, so they differ from one machine to the next.

- Skills appear as `/skill:name`. A skill can also run in the middle of a message: type ++slash++ after your text, and the menu lists only skills. The [omp skills guide](https://omp.sh/docs/skills#install-a-skill) explains how to install or write one.
- Once the agent uses skills, a **Skills** control appears in the dock. Open it to list the skills in context and read one.
- Commands from plugins, extensions and your own command files appear too, such as `/init`.
