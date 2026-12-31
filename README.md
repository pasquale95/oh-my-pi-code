<!-- markdownlint-disable MD041 -->
<p align="center">
  <img src="./resources/icon.png" alt="Oh My Pi Code extension icon" width="110">
</p>

<h1 align="center">Oh My Pi Code</h1>

<p align="center"><strong>The <a href="https://github.com/can1357/oh-my-pi">oh-my-pi</a> coding agent, docked in VS Code. Any model, one chat, right next to your code.</strong></p>

<p align="center">
  <a href="https://code.visualstudio.com"><img src="https://img.shields.io/badge/VS%20Code-1.90%2B-007ACC?style=flat&colorA=222222&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0iI2ZmZmZmZiIgZD0iTTE3LjYgMi4zIDkuNCA5LjggNC42IDYuMiAzIDd2MTBsMS42LjggNC44LTMuNiA4LjIgNy41TDIyIDIwVjR6TTQuNiAxNC42VjkuNEw3LjQgMTJ6bTguNC0yLjYgNC40LTMuNHY2Ljh6Ii8%2BPC9zdmc%2B" alt="VS Code 1.90 or later"></a>
  <a href="https://bun.sh"><img src="https://img.shields.io/badge/tooling-Bun-f472b6?style=flat&colorA=222222&logo=bun&logoColor=white" alt="Bun"></a>
  <a href="https://bun.sh"><img src="https://img.shields.io/badge/Bun-1.5.0-f472b6?style=flat&colorA=222222" alt="Bun version"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/pasquale95/oh-my-pi-code?style=flat&colorA=222222&colorB=58A6FF" alt="License"></a>
  <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat&colorA=222222&logo=typescript&logoColor=white" alt="TypeScript"></a>
  <a href="https://pasquale95.github.io/oh-my-pi-code/"><img src="https://img.shields.io/badge/docs-online-3FB950?style=flat&colorA=222222" alt="Documentation"></a>
  <a href="https://github.com/pasquale95/oh-my-pi-code/actions/workflows/ci.yml"><img src="https://img.shields.io/github/check-runs/pasquale95/oh-my-pi-code/main?nameFilter=ci-build&label=build&style=flat&colorA=222222" alt="Build status"></a>
  <a href="https://github.com/pasquale95/oh-my-pi-code/actions/workflows/ci.yml"><img src="https://img.shields.io/github/check-runs/pasquale95/oh-my-pi-code/main?nameFilter=ci-tests&label=tests&style=flat&colorA=222222" alt="Tests status"></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=pasquale95.oh-my-pi-code"><img src="https://img.shields.io/badge/dynamic/xml?url=https%3A%2F%2Fvsmarketplacebadges.dev%2Finstalls-short%2Fpasquale95.oh-my-pi-code.svg&query=substring-after(%2F%2F*%5Blocal-name()%3D'title'%5D%2C'%3A%20')&label=VS%20Code%20installs&style=flat&colorA=222222&color=007ACC" alt="VS Code Marketplace installs"></a>
  <a href="https://open-vsx.org/extension/pasquale95/oh-my-pi-code"><img src="https://img.shields.io/open-vsx/dt/pasquale95/oh-my-pi-code?label=Open%20VSX%20downloads&style=flat&colorA=222222&colorB=A60EE5" alt="Open VSX downloads"></a>
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=pasquale95.oh-my-pi-code"><img src="https://img.shields.io/badge/Install-VS%20Code%20Marketplace-007ACC?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0iI2ZmZmZmZiIgZD0iTTE3LjYgMi4zIDkuNCA5LjggNC42IDYuMiAzIDd2MTBsMS42LjggNC44LTMuNiA4LjIgNy41TDIyIDIwVjR6TTQuNiAxNC42VjkuNEw3LjQgMTJ6bTguNC0yLjYgNC40LTMuNHY2Ljh6Ii8%2BPC9zdmc%2B" alt="Install from the VS Code Marketplace"></a>
  <a href="https://open-vsx.org/extension/pasquale95/oh-my-pi-code"><img src="https://img.shields.io/badge/Install-Open%20VSX-A60EE5?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0iI2ZmZmZmZiIgZD0iTTMuMTIgMGg4Ljg2bDQuNDIxIDcuNjY3SDcuNTZabTEzLjg2OCA4LjY4NSA0LjQyIDcuNjQ4TDE2Ljk4OCAyNGwtNC40Mi03LjY2N1oiLz48cGF0aCBmaWxsPSIjZmZmZmZmIiBkPSJNNy4wMTIgOC42ODVoOC44NmwtNC40MiA3LjY0OGgtOC44NloiLz48L3N2Zz4%3D" alt="Install from Open VSX"></a>
</p>

<p align="center">
  <img src="./docs/assets/gifs/overview.gif" alt="Oh My Pi Code in VS Code: fixing selected code, approving a plan and a command, steering the agent, following a goal, and running subagents and side-by-side chats" width="900">
</p>

## Table of contents <!-- omit in toc -->

- [Why](#why)
- [Use any model](#use-any-model)
- [Approve tools and answer questions in the chat](#approve-tools-and-answer-questions-in-the-chat)
- [Point at the code you mean](#point-at-the-code-you-mean)
- [Run several agents side by side](#run-several-agents-side-by-side)
- [Follow the subagents](#follow-the-subagents)
- [Ask on the side](#ask-on-the-side)
- [Go back and branch](#go-back-and-branch)
- [Use the commands you know](#use-the-commands-you-know)
- [Run it in a container](#run-it-in-a-container)
- [Speak your prompt](#speak-your-prompt)
- [Requirements](#requirements)
- [Install](#install)
  - [From the marketplace](#from-the-marketplace)
  - [From a release package](#from-a-release-package)
  - [From source](#from-source)
- [Documentation](#documentation)
- [Contributing](#contributing)

## Why

I spend most of my day in VS Code, and Claude Code quickly became part of how I work. What I did not like was being tied to a single family of models. Oh My Pi Code keeps the editor experience that Claude Code and similar extensions made familiar, but runs [`omp`](https://omp.sh/docs) underneath. Every model and provider `omp` supports works in the chat, and your sessions, settings and rules stay in `omp`, shared with the terminal.

## Use any model

Switch provider and model at any point in a session, and set the thinking level or let Auto choose it for each message. [Models and thinking](https://pasquale95.github.io/oh-my-pi-code/guides/models-and-thinking/)

<p align="center">
  <img src="./docs/assets/gifs/model-picker.gif" alt="Picking a model in the chat, raising its thinking level on the slider, then turning Auto on" width="880">
</p>

## Approve tools and answer questions in the chat

When `omp` asks before it runs a tool, or asks you a question, the request shows up in the transcript and waits for your answer. [Approvals and questions](https://pasquale95.github.io/oh-my-pi-code/guides/approvals-and-questions/)

<p align="center">
  <img src="./docs/assets/gifs/approve-tool.gif" alt="A bash command waiting for approval in the chat, with Approve and Deny buttons" width="880">
</p>

## Point at the code you mean

Send the selection or the current file, mention files with `@` and GitHub issues with `#`, and review the edits in the chat. [Editor context](https://pasquale95.github.io/oh-my-pi-code/guides/editor-context/)

<p align="center">
  <img src="./docs/assets/gifs/editor-context.gif" alt="Selected lines in the editor sent to the chat with a test file, and the agent fixing the bug" width="880">
</p>

## Run several agents side by side

Open more chats in tabs or split panes. Each one runs its own session. [Tabs and split panes](https://pasquale95.github.io/oh-my-pi-code/guides/tabs-and-panes/)

<p align="center">
  <img src="./docs/assets/gifs/split-panes.gif" alt="Two chat panes side by side, each running its own agent" width="880">
</p>

## Follow the subagents

See the helper agents that `omp` starts while they work, and talk to any of them directly. [Subagents](https://pasquale95.github.io/oh-my-pi-code/guides/subagents/)

<p align="center">
  <img src="./docs/assets/gifs/subagents.gif" alt="The Subagents panel listing three subagents and their status" width="880">
</p>

## Ask on the side

Ask a quick question about the session without interrupting the agent. [Side questions](https://pasquale95.github.io/oh-my-pi-code/guides/side-questions/)

<p align="center">
  <img src="./docs/assets/gifs/side-question.gif" alt="A side question and its answer shown below the main conversation" width="880">
</p>

## Go back and branch

Resume, fork and branch sessions. They are the same sessions you use in the terminal. [Sessions](https://pasquale95.github.io/oh-my-pi-code/guides/sessions/)

<p align="center">
  <img src="./docs/assets/gifs/session-tree.gif" alt="The session tree with the branches of a conversation" width="880">
</p>

## Use the commands you know

Type `/` for the `omp` slash commands and your skills, plus some commands made for the editor. [Slash commands](https://pasquale95.github.io/oh-my-pi-code/reference/slash-commands/)

<p align="center">
  <img src="./docs/assets/gifs/slash-commands.gif" alt="The slash command menu open in the chat" width="880">
</p>

## Run it in a container

Run `omp` and its tools in Docker or Podman, with workspace folders mounted automatically and optional extra mounts. [Container mode](https://pasquale95.github.io/oh-my-pi-code/guides/container-mode/)

<p align="center">
  <img src="./docs/assets/gifs/container-mode.gif" alt="Switching a chat to a Podman container, checking its mounts, and the agent answering from Linux" width="880">
</p>

## Speak your prompt

Dictate a prompt with your microphone, check the text, and send it. [Dictation](https://pasquale95.github.io/oh-my-pi-code/guides/dictation/)

<p align="center">
  <img src="./docs/assets/gifs/dictation.gif" alt="A spoken question appearing as text in the message box, then sent to the agent" width="880">
</p>

## Requirements

The extension needs an editor and a working `omp`.

- VS Code 1.90 or later, or VSCodium 1.90 or later.
- The [`omp` CLI](https://omp.sh/docs/quickstart), 19.9.0 recommended, with a model and provider already configured.

## Install

Pick the way that suits you. All of them install the same extension, `pasquale95.oh-my-pi-code`.

### From the marketplace

Search for "Oh My Pi Code" in the Extensions view. VS Code uses the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=pasquale95.oh-my-pi-code) and VSCodium uses [Open VSX](https://open-vsx.org/extension/pasquale95/oh-my-pi-code). From a terminal:

```bash
code --install-extension pasquale95.oh-my-pi-code
```

### From a release package

Every [GitHub release](https://github.com/pasquale95/oh-my-pi-code/releases/latest) has the packaged extension attached as a `.vsix` file. Download it and install it, replacing `VERSION` with the version in the file name:

```bash
code --install-extension ./oh-my-pi-code-VERSION.vsix
```

Use `codium` instead of `code` in VSCodium. You can also run **Extensions: Install from VSIX...** from the Command Palette and pick the downloaded file.

### From source

Building needs [Bun](https://bun.sh) 1.5.0, plus Node 22 or later and npm on `PATH`. Clone the repository and install the build into VS Code:

```bash
git clone https://github.com/pasquale95/oh-my-pi-code.git
cd oh-my-pi-code
bun install --frozen-lockfile
bun run local:install
```

Then run **Developer: Reload Window** to load it.

## Documentation

The full documentation is at [pasquale95.github.io/oh-my-pi-code](https://pasquale95.github.io/oh-my-pi-code/).

- [Getting started](https://pasquale95.github.io/oh-my-pi-code/getting-started/installation/): install the extension and `omp`.
- [Guides](https://pasquale95.github.io/oh-my-pi-code/guides/chatting/): chatting, editor context, tabs, sessions, approvals, models and subagents.
- [Reference](https://pasquale95.github.io/oh-my-pi-code/reference/keyboard-shortcuts/): keyboard shortcuts, slash commands, the Command Palette, settings and troubleshooting.

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to set up the repository and learn how changes are made.
