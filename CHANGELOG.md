# Changelog

All notable changes to Oh My Pi Code are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Type `/pause` to hold the main agent, its subagents and its advisors before their next step, for example to review the changes so far. Nothing is cut off: click **Resume** in the banner above the message box, or type `/pause` again, and the work goes on ([#12](https://github.com/pasquale95/oh-my-pi-code/issues/12)). Needs omp 19.9.2.
- A subagent's conversation now slides in from the right when you open it, and back out when you return, so you can see that you went one level deeper. Nothing slides when your system asks for reduced motion ([#93](https://github.com/pasquale95/oh-my-pi-code/issues/93)).

### Fixed

- A chat closed with the **x** in its header now slides out again. Before, it vanished at once and the chat next to it jumped to its new size.
- Subagent rows in the task card and in the **Subagents** list keep the same height from start to finish. The second line shows moving dots until the subagent says what it is doing, and how it ended and how long it ran once it finishes ([#97](https://github.com/pasquale95/oh-my-pi-code/issues/97)).

## [1.3.2] - 2027-01-01

### Added

- The **Subagents** list now shows the newest tasks first, so a subagent you just launched is easy to find. To show the oldest first or sort by name, use the new **Subagent sort order** setting ([#84](https://github.com/pasquale95/oh-my-pi-code/pull/84) by [@vlakam](https://github.com/vlakam)).
- You can now hold **Shift** and drop files from your system onto the message box to attach them. The agent sees dropped images and gets a copy of any other file, so your original does not change ([#85](https://github.com/pasquale95/oh-my-pi-code/pull/85) by [@beetrootpaul](https://github.com/beetrootpaul)).
- A week after you first open the chat, the start page shows a card inviting you to star the project on GitHub. Opening the page or closing the card hides it permanently, and **Maybe later** brings it back after a month.

### Fixed

- The `#` list no longer closes by itself when the repository has no open issues or pull requests, for example on a branch that tracks a fork. It now also looks in your `origin` and `upstream` remotes, and says so when there is nothing to list.
- The `#` list now explains in your display language why it cannot show issues and pull requests, for example when VS Code has no access to GitHub.

## [1.3.1] - 2026-12-31

### Added

- The model picker and the `$` list show your saved model presets above the models, with a check on the active one. Click one, or move to it with the arrow keys and press Enter, to switch to it. The presets have their own icon in the column on the left, which shows only them ([#67](https://github.com/pasquale95/oh-my-pi-code/pull/67) by [@vlakam](https://github.com/vlakam)). Needs omp 19.9.0.
- Click the percentage above the message box to see what fills the context: the system prompt, tools, messages, thinking and tool output each have a color in one bar and a row with their tokens. The bar also shows the space omp keeps free for automatic compaction and how much is left before it runs ([#53](https://github.com/pasquale95/oh-my-pi-code/issues/53)). Needs omp 19.9.0.

### Changed

- The `@` and `#` lists open at once: they show the files, issues and pull requests from the last time while they look for new ones, or a loading line the first time. Finding files is also much faster in projects with a large `node_modules` folder.
- Popups slide out from under the control that opens them and back when they close, with the same motion as a pane: up from the message box and down from the header. Nothing slides when your system asks for reduced motion.
- The model picker has a column with the icons of your providers: click one or more to see only their models, and click again to turn them off. Next to each model you now see the omp roles it holds, such as **default** or **slow**; a dashed label means omp chose the model itself. Providers now show their real names, such as **OpenAI**.
- The thinking slider is now at the foot of the model picker, with **Auto** as a switch next to it. The picker opens on the current model; move to another one with the arrow keys to choose its level before you switch to it. The mouse no longer moves the highlight. Press the left and right arrows in the empty search box to move the slider. Shift+Tab shows the picker while it changes the level.
- The `$` list shows the omp roles of each model too. It also has the thinking slider, opens on the current model and works like the model picker.
- The lists that `$`, `/` and `#` open have the same column: provider icons for models, one icon per category for commands, such as skills or MCP prompts, and one each for pull requests and issues. While you type, only the icons of groups with a match show. In the `/` and `#` lists the icons now have the colors they have in the message box.
- Custom commands, project commands and MCP prompts have clearer icons, and each family of commands now has its own color, in the `/` list and in your messages.
- The search boxes of the model picker, the session list and the session tree no longer have a frame around them.
- The hint in the empty message box now also names `#` for issues. When tips are off, the start page shows the same four characters, `@`, `#`, `/` and `$`, in place of the shortcut that adds the selection.
- Approval cards show the reason, path or language first, and a long command, file content or other tool input as a short preview you can expand. The preview follows the **Collapse tool input** and **Tool input preview lines** settings.

### Fixed

- The two compaction marks on the context bar now show where omp really prepares and runs automatic compaction, also after you change its threshold or switch models, and for subagents too. A mark is missing when omp does not take that step ([#66](https://github.com/pasquale95/oh-my-pi-code/issues/66)). Needs omp 19.9.0.
- **Session totals** in the context popover no longer keep the numbers of the previous session when you switch sessions while it is open.
- The chat now starts as soon as you trust the workspace, instead of showing the untrusted notice until VS Code restarts ([#61](https://github.com/pasquale95/oh-my-pi-code/issues/61)).

## [1.3.0] - 2026-12-30

### Changed

- The agent's steps now read as short lines, each with its tool's icon, the same one as its button in the dock, that changes color while the tool runs and turns green when it succeeds. A line such as **Worked for 8.2s** closes them once the agent answers. Click a line or its icon, which stands out as you point at it, to open or close the step. The newest step shows its whole card until the next one arrives, tools that run at the same time all stay open until they end, and longer runs hold their older steps behind a counter you can open.
- What the agent is doing, such as working, compacting or waiting for your approval, now shows on a line above the message box with the running time, so it stays in view while you scroll.
- Thinking reads as plain text along a line, with a dot for each new thought. Thoughts in a row form one block that scrolls and fades where it hides text; its icon closes it and opens it again in full. New thoughts, replies and side answers are typed out one after the other, from the first letter and at an even pace.
- A command in the background shows its output live and stays marked as running until it ends, also after the agent answered, instead of turning green at once. Waiting for it no longer adds a step: a wait shows only when it is for something else, named after the job, or as a list of jobs with their state above the full result.
- A tool's input and output now show up to five lines instead of one and scroll up and down inside the card, with a fade where text is hidden. To change the sizes, use **Tool input preview lines** and **Tool output preview lines** in the settings.
- Edits have their own card, with a section for each changed file: its path, the lines added and removed, and the changes with line numbers and the colors of your editor theme. An edit of more than three files starts as a list you open file by file, and a click on a path opens the file at the change ([#50](https://github.com/pasquale95/oh-my-pi-code/issues/50)).
- The advisor and the thinking menu use the same icons in the dock as in the chat, and **Fast** has a rocket, so it no longer looks like skills.
- The top edge of the message box is now a bar that fills with the context, instead of a ring in the dock. The filled part and the glow above it are in color, and the free part is gray. The percentage and, where it fits, the size of the context window stand above it and open the details. Two marks show about where omp may prepare and runs automatic compaction, and the bar turns to the warning color from the first one.
- Point at the answer that ends a turn to see how long the turn took, the tokens it used and what it cost.
- A new pane slides in from the side it opens on, and a closed one slides back out, while the other panes grow or shrink with it. Resizing a pane and switching tabs are also smoother in long chats ([#51](https://github.com/pasquale95/oh-my-pi-code/issues/51)).
- The focused pane, also when it is the only one, has a thin line under its title bar instead of a frame, with a soft glow that fades into the title. The selected tab has the same line ([#52](https://github.com/pasquale95/oh-my-pi-code/issues/52)).
- In a pane that is not the focused one, the message box shrinks to one line, so the chat gets more room. The controls below it, such as the model, stay in view, and so do the start of your draft, attachments and queued messages.
- Files, issues, pull requests, commands and skills now read as an icon and a short bold name inside your text, such as `app.ts:10-24` or `my-repo #64`, both while you type and in sent messages. Each kind has its own icon, and issues and pull requests have GitHub's green. Click an issue or pull request to open it on GitHub. In the message box, one Backspace removes a whole reference, and undo also takes back a file or selection you added from the editor. Files you mention in the text no longer show a second time as a card above it.

### Fixed

- With omp 19.8.15, a side question that is itself an instruction for the agent shows **Send to agent** again; the button sends your question word for word.
- In High Contrast Light themes, the walking π and the loading dots use the theme's own color instead of a pale cyan.

## [1.2.0] - 2026-12-26

### Added

- **Loop** is now one of the modes. A **Loop** button in the dock shows how much of a loop is left and ends it, and waves in the chat mark where the loop repeats and pauses. Steering during a loop now runs your message once and keeps the loop's prompt ([#12](https://github.com/pasquale95/oh-my-pi-code/issues/12)).
- Goals: `/goal` and `/guided-goal` work as in the terminal. A **Goal** button in the dock shows the state and the tokens used. It opens the objective, where you continue, pause, resume or drop the goal and change its token budget. omp continues a goal by itself only when its **Goal Continuation Modes** setting contains `rpc`; otherwise click **Continue** after each turn ([#12](https://github.com/pasquale95/oh-my-pi-code/issues/12)).
- Text widgets that omp extensions set, such as a live todo list, now show above or below the message box, and you can minimize each one to a single row ([#45](https://github.com/pasquale95/oh-my-pi-code/issues/45)).

### Changed

- While you dictate, the composer glow and the recording bars follow your microphone loudness ([#16](https://github.com/pasquale95/oh-my-pi-code/issues/16)).
- The todo list and a subagent's plan now update the moment they change from an eval cell ([#8](https://github.com/pasquale95/oh-my-pi-code/issues/8)).
- The thinking slider no longer offers Off for models that cannot turn thinking off, such as Claude Opus 5.6.
- Questions from omp and its extensions keep their line breaks and show the description of each option.
- With omp 19.8.11 or later, a side answer can draft a prompt for the agent without any setup, also when you only ask for a change or a correction. Turn off omp's `btw.inject` setting to stop it.

## [1.1.1] - 2026-12-21

### Changed

- The plan approval card puts Approve and execute first and no longer shows the start of the plan; use Open plan to read it.

### Fixed

- Slash command output, such as `/usage`, shows in full instead of being cut to five lines.

## [1.1.0] - 2026-12-19

### Added

- Plan mode: a **Plan** switch in the modes control, and an **Open plan** button on the plan approval that opens the plan file to read or edit before you approve it ([#12](https://github.com/pasquale95/oh-my-pi-code/issues/12)).
- The Advisor row in the modes popover shows which model reviews the turns, one line per advisor when omp runs several, and why an advisor cannot review ([#10](https://github.com/pasquale95/oh-my-pi-code/issues/10)).
- `/handoff --local` saves a brief of the session to a file without calling a model, and the chat shows where it was saved ([#27](https://github.com/pasquale95/oh-my-pi-code/issues/27)).

### Changed

- The microphone shows whenever omp has dictation on and hides while it is off, so a click no longer fails with a popup. **Show dictation** is now on by default ([#15](https://github.com/pasquale95/oh-my-pi-code/issues/15)).
- The Fast switch follows omp's own report of which models support Fast, and Fast left on for a model without it can still be turned off.
- Side questions follow omp's `btw.inject` setting: the drafted prompt for the main agent appears only when that setting is on.
- The Advisor, Extended context and Computer use switches follow omp's own state, so an advisor that omp turns on by default shows as on ([#9](https://github.com/pasquale95/oh-my-pi-code/issues/9)).

### Fixed

- A tool approval always shows on the card of the call it gates, also for parallel calls with the same arguments, and an approval for a call made from Eval shows on the Eval card ([#5](https://github.com/pasquale95/oh-my-pi-code/issues/5)).

## [1.0.5] - 2026-12-16

### Added

- A side-question answer can draft a prompt for the main agent, shown as a card with a **Send to agent** button ([#13](https://github.com/pasquale95/oh-my-pi-code/issues/13)).

### Changed

- The recap of an answered question marks a note on an option you did not pick with "(not chosen)".

### Fixed

- The file list of an edit tool card is correct for an indented or heredoc-wrapped `apply_patch` ([#29](https://github.com/pasquale95/oh-my-pi-code/issues/29)).

## [1.0.4] - 2026-12-14

### Added

- The editor title bar shows an **Oh My Pi Code** button that opens the chat ([#32](https://github.com/pasquale95/oh-my-pi-code/issues/32)).
- A tool card's IN section has an **Open input in editor** button, so a long command or argument list can be read in full on a narrow view.

### Fixed

- Scrolling a tool card's IN or OUT section sideways no longer hides its text behind a fading scrollbar.

## [1.0.3] - 2026-12-14

### Changed

- Permission requests from omp plugins now show as approval cards, like tool approvals, because the extension follows omp's own approval marker instead of reading the request text. This needs omp 19.5.1 or later.
- The Edit card lists every edited file for edits in omp's new default edit format.
- The thinking control and the **Pick Thinking Level** command offer Persistent on models that support it, and show its name when it is active. The command now lists only the levels the current model accepts.
- An approval card can be dismissed with its close button or Escape without picking a choice, so a permission prompt that offers only a grant no longer leaves omp waiting.
- Advisor concern and blocker notes have a yellow or red border, matching their heading color.

### Fixed

- Sessions get their automatic name again: naming failed in VS Code before the extension could send `/rename`.

## [1.0.2] - 2026-12-11

### Added

- Pressing Shift+Enter on a list line in the message box starts the next item for you (`-`, `2.`, `- [ ]`, `>`), renumbers the items below, and ends the list on an empty item ([#25](https://github.com/pasquale95/oh-my-pi-code/pull/25)).
- While omp pauses the agent for advisor review, the activity row says so and names the advisors it waits for, instead of showing the usual working words ([#26](https://github.com/pasquale95/oh-my-pi-code/pull/26)).

### Changed

- Advisor notes open by default at every severity, not only blockers ([#26](https://github.com/pasquale95/oh-my-pi-code/pull/26)).
- The session totals add a `+` to tokens and cost when a provider call reported no token counts, because those totals are then incomplete ([#26](https://github.com/pasquale95/oh-my-pi-code/pull/26)).

## [1.0.1] - 2026-12-08

### Added

- A subagent row shows the programs its bash call runs, such as `rg · sed`, next to its intent ([#23](https://github.com/pasquale95/oh-my-pi-code/pull/23)).
- Math in replies and messages renders as typeset formulas: `$x^2$` and `\(x^2\)` inline, `$$…$$` and `\[…\]` as blocks, with the same delimiter rules as the omp terminal ([#24](https://github.com/pasquale95/oh-my-pi-code/pull/24)).

### Changed

- Pressing Shift+Tab in the message box now cycles the thinking level through Off, Auto and the model's levels in the same order as the omp terminal, without moving focus ([#22](https://github.com/pasquale95/oh-my-pi-code/pull/22)).
- The thinking control now shows Auto whenever omp reports it, including after a reload, and offers only the levels omp allows for the model ([#22](https://github.com/pasquale95/oh-my-pi-code/pull/22)).

### Fixed

- The card of a command that omp moved to the background shows the command's final output once it finishes, including after you reload the window or resume the session ([#23](https://github.com/pasquale95/oh-my-pi-code/pull/23)).
- Gradients, clip paths and filters in the SVG images of an `ask` form now render ([#23](https://github.com/pasquale95/oh-my-pi-code/pull/23)).

### Removed

- The Increase Thinking Level, Decrease Thinking Level and Toggle Auto Thinking commands and their Ctrl+Shift+Arrow shortcuts; use Shift+Tab or the thinking control instead ([#22](https://github.com/pasquale95/oh-my-pi-code/pull/22)).

## [1.0.0] - 2026-12-07

### Added

- Sending only `.` or `c` continues the agent, as in the omp terminal, instead of sending them as a message. omp's Continue Shortcuts setting controls which texts do this.
- The settings page shows the extension version next to the logo.
- Antigravity models show the Antigravity logo instead of the Google one.

### Changed

- The Marketplace and Open VSX listing now names oh-my-pi in full, so searches for "oh-my-pi" find the extension, and it no longer appears under the Programming Languages category ([#19](https://github.com/pasquale95/oh-my-pi-code/pull/19)).
- An omp older than the version the extension is built for now starts with a warning that recommends updating, instead of being refused.

### Fixed

- In questions laid out as a table with one choice per row, each option now shows its own label instead of the column header.
- Queued messages are no longer stuck after steering the running turn fails.

## [0.1.0] - 2026-12-07

### Added

- Initial release: chat with the omp coding agent from a VS Code sidebar, share editor context, and answer its approvals and questions inline.
