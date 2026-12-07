<!-- markdownlint-disable MD045 -->

# Installation

Install Oh My Pi Code in VS Code or VSCodium to use the omp coding agent alongside your code.

## Table of contents <!-- omit in toc -->

- [Requirements](#requirements)
- [Install the extension](#install-the-extension)
  - [From the marketplace](#from-the-marketplace)
  - [From the terminal](#from-the-terminal)
  - [From a GitHub release](#from-a-github-release)
  - [From source](#from-source)
- [How the extension finds omp](#how-the-extension-finds-omp)
- [Install omp](#install-omp)

## Requirements

Check these minimum versions before starting a chat. If you don’t have the CLI yet, see [Install omp](#install-omp).

| Requirement | Version |
| --- | --- |
| VS Code or VSCodium | 1.90 or later |
| `omp` CLI | 19.4.8 recommended |

## Install the extension

### From the marketplace

Use VS Code Marketplace for VS Code or Open VSX for VSCodium.

<div class="omp-badges">
  <a class="omp-badge omp-badge--vscode" href="https://marketplace.visualstudio.com/items?itemName=pasquale95.oh-my-pi-code"><img src="../../assets/vscode.svg" alt="">VS Code</a>
  <a class="omp-badge omp-badge--openvsx" href="https://open-vsx.org/extension/pasquale95/oh-my-pi-code"><img src="../../assets/openvsx.svg" alt="">Open VSX</a>
</div>

### From the terminal

Install the published extension for VS Code with the `code` command:

```bash
code --install-extension pasquale95.oh-my-pi-code
```

### From a GitHub release

Every [GitHub release](https://github.com/pasquale95/oh-my-pi-code/releases) has the packaged extension attached as `oh-my-pi-code-VERSION.vsix`. Download it and install it, replacing `VERSION` with the version in the file name:

=== "![](../assets/vscode.svg){ .omp-tab-icon } VS Code"

    ```bash
    code --install-extension ./oh-my-pi-code-VERSION.vsix
    ```

=== "![](../assets/openvsx.svg){ .omp-tab-icon } VSCodium"

    ```bash
    codium --install-extension ./oh-my-pi-code-VERSION.vsix
    ```

You can also run **Extensions: Install from VSIX...** from the Command Palette and pick the downloaded file.

### From source

Building from source requires Bun 1.4.4, Node, and npm on your `PATH`. Clone the [Oh My Pi Code repository](https://github.com/pasquale95/oh-my-pi-code) and install its dependencies from the checkout:

```bash
bun install --frozen-lockfile
```

=== "![](../assets/vscode.svg){ .omp-tab-icon } VS Code"

    Build and install the extension:

    ```bash
    bun run local:install
    ```

=== "![](../assets/openvsx.svg){ .omp-tab-icon } VSCodium"

    Package the extension and install the resulting file:

    ```bash
    bun run package --out oh-my-pi-code-local.vsix
    codium --install-extension oh-my-pi-code-local.vsix --force
    ```

In either editor, run **Developer: Reload Window** to load the new build.

## How the extension finds omp

The extension looks for omp automatically. If the chat cannot find it, set `omp.cliPath` to the full path to your omp executable or Bun source entry point. Clear the setting to restore automatic detection.

Click on **Settings** or run **Open Extension Settings** from the Command Palette.

If omp still does not start, [check the setup screen](../reference/troubleshooting.md#the-chat-shows-a-setup-screen).

## Install omp

Follow the [omp quickstart](https://omp.sh/docs/quickstart) to install omp. Then run `omp` in a terminal to configure a model and sign in to its provider.

`omp` can be the compiled binary, or a source checkout run through [Bun](https://bun.sh). Update a compiled install with `omp update --stable`.

Check your version. The extension is built for 19.4.8; an older version starts with a warning:

```bash
omp --version
```
