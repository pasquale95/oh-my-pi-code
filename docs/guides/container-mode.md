<!-- markdownlint-disable MD045 -->

# Container mode

Container mode runs omp and its tools in a Docker or Podman container instead of on your machine. The container sees your workspace folders and any extra folders you mount, while you keep working with your VS Code workspace as usual.

Direct mode stays the default. A container is not a complete security boundary: read [what it does not protect](#what-the-container-does-not-protect) before you rely on it.

## Table of contents <!-- omit in toc -->

- [Run a tab in a container](#run-a-tab-in-a-container)
- [Build an image](#build-an-image)
- [Set it up](#set-it-up)
- [Share your login with host credentials](#share-your-login-with-host-credentials)
- [Global and project mounts](#global-and-project-mounts)
- [Fit the container to your machine](#fit-the-container-to-your-machine)
- [What the container does not protect](#what-the-container-does-not-protect)

## Run a tab in a container

![Starting a tab in a container, checking its mounts from the dock, and sending a message](../assets/videos/container-mode.mp4)

Once [container mode is set up](#set-it-up), the `omp.container.enabled` setting decides how new tabs start. The toggle in the pane header switches one tab between your machine and a container.

- The toggle shows only on a clean session, before you send the first message. Clicking it restarts omp in the other mode.
- The choice applies to that tab only and is not saved as a setting.
- In a container tab, click the package icon in the dock bar to see the runtime, the image and every mount with its access. Check it before you let an unfamiliar project run.

If the container does not start, see [A container does not start](../reference/troubleshooting.md#a-container-does-not-start). omp never falls back to running on your machine.

## Build an image

There is no public image with omp yet. Build one from the [oh-my-pi repository](https://github.com/can1357/oh-my-pi), which ships a Dockerfile.

```bash
git clone https://github.com/can1357/oh-my-pi.git
cd oh-my-pi
podman build -t omp-local:latest .
```

With Docker, run `docker build` instead. Rebuild the image when you update omp: the extension checks the omp version in the image before every start.

## Set it up

You need a container runtime, the image you built, and an open folder. Container mode never starts without a folder, and it never falls back to your home folder.

Set the runtime and the image in your user settings, or on the extension's settings page under **Container**. The runtime is `docker` unless you name another one.

![The Container page of the extension's settings](../assets/images/container-settings.png)

```json
{
  "omp.container.enabled": true,
  "omp.container.runtime": "podman",
  "omp.container.image": "omp-local:latest"
}
```

Container settings apply the next time omp starts. Each machine keeps its own values, and Settings Sync does not copy them. The full list is in the [settings reference](../reference/settings.md#container).

## Share your login with host credentials

A container keeps its own omp state, so it starts with no login: no provider sign-in and no API keys. Host environment variables, such as provider keys, are not passed to it either.

Turn on `omp.container.useHostCredentials` to reuse the login you already have on your machine. You do not need to sign in to your model providers again inside the container.

```json
{
  "omp.container.useHostCredentials": true
}
```

The extension starts an auth broker with the omp installed on your machine. The login store stays on your machine, and the broker hands the container the credentials it asks for over a local connection. The broker lives as long as the VS Code window.

```mermaid
sequenceDiagram
    participant C as Container omp
    participant B as Auth broker on your machine
    participant S as Your login store
    C->>B: Ask for a credential
    B->>S: Read the login
    B-->>C: Send the credential
```

- It needs omp installed on your machine too. The start fails when the extension finds none.
- Tools running in the container can read, disable and overwrite every credential on your machine. Turn it on only for images you trust.
- On Linux the container also uses the host network, so it can reach and open ports on your machine.
- If your machine already uses a remote auth broker for omp, this setting cannot share that login.

## Global and project mounts

A container sees no file of your machine unless it is mounted. Every workspace folder is mounted for you, writable, at the same path. Two settings add more, and they have different jobs.

| Setting | Where to set it | Use it for |
| --- | --- | --- |
| `omp.container.globalMounts` | User settings | What omp needs in every project, such as your skills and rules in `~/.agents`, or a shared `models.yml` |
| `omp.container.projectMounts` | Workspace or folder settings | Folders only one project needs, such as test fixtures or a sibling repository |

Keep project-specific folders out of the global list, so every other project does not see them. A project value set in user settings applies to every window.

```json
{
  "omp.container.globalMounts": ["~/.agents", "~/.omp/agent/models.yml"],
  "omp.container.projectMounts": ["/data/fixtures", "~/my-repo:ro"]
}
```

- An entry is a path, or a path and flags separated by `:`. Paths start with `~/` or are absolute, and can point to a file.
- Without flags an entry is read-only. Flags replace that default and go to the runtime unchanged, so `rw` makes it writable. If you add flags, include `ro` to keep it read-only.
- A project mount wins over a global mount and over the automatic ones, so `~/my-repo:ro` makes that workspace folder read-only.
- An entry whose path does not exist is skipped with a warning.
- Mount only files you reviewed. `config.yml` can hold secrets, and mounting it exposes them, even read-only. omp can read a single mounted file but cannot save changes to it.
- Project mounts apply once the workspace is trusted, like any workspace setting.

## Fit the container to your machine

Container mode runs on Linux and macOS hosts. How the container should run depends on your runtime and on whether it runs as root. The table shows the **User mapping** we recommend for each runtime, as the extension's settings page names it: **None** keeps the image's user, **Your user** runs as your user and group, and **Keep user ID** keeps your user ID (Podman only).

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    | Runtime | User mapping | Notes |
    | --- | --- | --- |
    | Podman machine | None | Files appear as yours on the host. |
    | Docker Desktop | None | Files appear as yours on the host. |

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    | Runtime | User mapping | Notes |
    | --- | --- | --- |
    | Podman, rootless | None | The container's root user is you, so files keep your ownership. Use **Keep user ID** with an image that runs as a user other than root. |
    | Docker, rootless | None | The container's root user is you, so files keep your ownership. |
    | Podman, rootful | Your user | Without it, the container runs as root on your machine. Needs an image with a home folder your user can write to. |
    | Docker, rootful | Your user | Without it, the container runs as root on your machine. Needs an image with a home folder your user can write to. |

    - On hosts with SELinux, such as Fedora, turn on `omp.container.selinuxRelabel` when the container is denied access to your folders. It relabels the workspace and session folders, which changes their SELinux label on your machine.

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    | Runtime | User mapping | Notes |
    | --- | --- | --- |
    | Any | — | Currently unsupported. Tabs start on your machine, and the toggle is hidden. |

Other runtime quirks are listed in [A container does not start](../reference/troubleshooting.md#a-container-does-not-start).

## What the container does not protect

Mounts limit the container's file system, not the editor tools omp can call. Treat a container with writable mounts as a convenience, not as a sandbox.

- In container mode omp can still read the editor's selection, the diagnostics of any file on your machine, and the debug state.
- It can still open files of your machine in the editor, also outside the mounts.
- Closing a file does not hide its diagnostics.
- A container with writable mounts can change those files.
- Host credentials give the container full read and write access to your credential store.
