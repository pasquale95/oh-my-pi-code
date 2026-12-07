<!-- markdownlint-disable MD041 -->
<p align="center">
  <img src="./resources/icon.png" alt="Oh My Pi Code extension icon" width="110">
</p>

<h1 align="center">Oh My Pi Code</h1>

<p align="center"><strong>The <a href="https://github.com/can1357/oh-my-pi">oh-my-pi</a> coding agent, docked in VS Code. Any model, one chat, right next to your code.</strong></p>

<p align="center">
  <a href="https://code.visualstudio.com"><img src="https://img.shields.io/badge/VS%20Code-1.90%2B-007ACC?style=flat&colorA=222222&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0iI2ZmZmZmZiIgZD0iTTE3LjYgMi4zIDkuNCA5LjggNC42IDYuMiAzIDd2MTBsMS42LjggNC44LTMuNiA4LjIgNy41TDIyIDIwVjR6TTQuNiAxNC42VjkuNEw3LjQgMTJ6bTguNC0yLjYgNC40LTMuNHY2Ljh6Ii8%2BPC9zdmc%2B" alt="VS Code 1.90 or later"></a>
  <a href="https://bun.sh"><img src="https://img.shields.io/badge/tooling-Bun-f472b6?style=flat&colorA=222222&logo=bun&logoColor=white" alt="Bun"></a>
  <a href="https://bun.sh"><img src="https://img.shields.io/badge/Bun-1.4.4-f472b6?style=flat&colorA=222222" alt="Bun version"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/pasquale95/oh-my-pi-code?style=flat&colorA=222222&colorB=58A6FF" alt="License"></a>
  <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat&colorA=222222&logo=typescript&logoColor=white" alt="TypeScript"></a>
  <a href="https://pasquale95.github.io/oh-my-pi-code/"><img src="https://img.shields.io/badge/docs-online-3FB950?style=flat&colorA=222222" alt="Documentation"></a>
  <a href="https://github.com/pasquale95/oh-my-pi-code/actions/workflows/ci.yml"><img src="https://img.shields.io/github/check-runs/pasquale95/oh-my-pi-code/main?nameFilter=ci-build&label=build&style=flat&colorA=222222" alt="Build status"></a>
  <a href="https://github.com/pasquale95/oh-my-pi-code/actions/workflows/ci.yml"><img src="https://img.shields.io/github/check-runs/pasquale95/oh-my-pi-code/main?nameFilter=ci-tests&label=tests&style=flat&colorA=222222" alt="Tests status"></a>
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=pasquale95.oh-my-pi-code"><img src="https://img.shields.io/badge/Install-VS%20Code%20Marketplace-007ACC?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0iI2ZmZmZmZiIgZD0iTTE3LjYgMi4zIDkuNCA5LjggNC42IDYuMiAzIDd2MTBsMS42LjggNC44LTMuNiA4LjIgNy41TDIyIDIwVjR6TTQuNiAxNC42VjkuNEw3LjQgMTJ6bTguNC0yLjYgNC40LTMuNHY2Ljh6Ii8%2BPC9zdmc%2B" alt="Install from the VS Code Marketplace"></a>
  <a href="https://open-vsx.org/extension/pasquale95/oh-my-pi-code"><img src="https://img.shields.io/badge/Install-Open%20VSX-A60EE5?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0iI2ZmZmZmZiIgZD0iTTMuMTIgMGg4Ljg2bDQuNDIxIDcuNjY3SDcuNTZabTEzLjg2OCA4LjY4NSA0LjQyIDcuNjQ4TDE2Ljk4OCAyNGwtNC40Mi03LjY2N1oiLz48cGF0aCBmaWxsPSIjZmZmZmZmIiBkPSJNNy4wMTIgOC42ODVoOC44NmwtNC40MiA3LjY0OGgtOC44NloiLz48L3N2Zz4%3D" alt="Install from Open VSX"></a>
</p>

<p align="center">
  <img src="./docs/assets/gifs/overview.gif" alt="Oh My Pi Code in VS Code: several chat panes running agents side by side" width="900">
</p>

## Table of contents <!-- omit in toc -->

- [Why](#why)
- [Requirements](#requirements)
- [Install](#install)
  - [From the marketplace](#from-the-marketplace)
  - [From a release package](#from-a-release-package)
  - [From source](#from-source)
- [Features](#features)
- [Documentation](#documentation)
- [Contributing](#contributing)

## Why

I spend most of my day in VS Code, and Claude Code quickly became part of how I work. What I did not like was being tied to a single family of models. Oh My Pi Code keeps the editor experience that Claude Code and similar extensions made familiar, but runs [`omp`](https://omp.sh/docs) underneath. Every model and provider `omp` supports works in the chat, and your sessions, settings and rules stay in `omp`, shared with the terminal.

## Requirements

The extension needs an editor and a working `omp`.

- VS Code 1.90 or later, or VSCodium 1.90 or later.
- The [`omp` CLI](https://omp.sh/docs/quickstart) 19.4.3 or later, with a model and provider already configured.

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

Building needs [Bun](https://bun.sh) 1.4.4, plus Node 22 or later and npm on `PATH`. Clone the repository and install the build into VS Code:

```bash
git clone https://github.com/pasquale95/oh-my-pi-code.git
cd oh-my-pi-code
bun install --frozen-lockfile
bun run local:install
```

Then run **Developer: Reload Window** to load it.

## Features

The chat lives in the sidebar and talks to `omp` running in the background.

- **Any model**: switch model and thinking level from the chat, among everything `omp` supports.
- **Editor context**: send the selection or the current file with one key, and mention files with `@`.
- **Approvals and questions**: allow or deny tool calls and answer the agent's questions right in the transcript.
- **Tabs and split panes**: run several conversations side by side, each with its own agent.
- **Sessions**: resume, fork and branch saved sessions without leaving the editor.
- **Slash commands and skills**: the `omp` commands you know, plus a few made for the editor.

## Documentation

The full documentation is at [pasquale95.github.io/oh-my-pi-code](https://pasquale95.github.io/oh-my-pi-code/).

- [Getting started](https://pasquale95.github.io/oh-my-pi-code/getting-started/installation/): install the extension and `omp`.
- [Guides](https://pasquale95.github.io/oh-my-pi-code/guides/chatting/): chatting, editor context, tabs, sessions, approvals, models and subagents.
- [Reference](https://pasquale95.github.io/oh-my-pi-code/reference/keyboard-shortcuts/): keyboard shortcuts, slash commands, the Command Palette, settings and troubleshooting.

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to set up the repository and learn how changes are made.
