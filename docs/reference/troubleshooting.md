# Troubleshooting

If the chat does not open, stops responding, or reports a sign-in or model error, start with what you see in VS Code. Each section below starts from a symptom and says whether to reconnect, change a setting, or check the logs.

## Table of contents <!-- omit in toc -->

- [The chat shows a setup screen](#the-chat-shows-a-setup-screen)
- [omp is older than recommended](#omp-is-older-than-recommended)
- [omp fails to start](#omp-fails-to-start)
- [omp stopped](#omp-stopped)
- [A container does not start](#a-container-does-not-start)
- [The workspace is not trusted](#the-workspace-is-not-trusted)
- [Sign-in and models](#sign-in-and-models)
- [Dictation does not work](#dictation-does-not-work)
- [Read the logs](#read-the-logs)

## The chat shows a setup screen

The setup screen appears when `omp` never connected. This happens when `omp` is missing, failed to start, or automatic startup is off. The screen names the cause.

1. Check that `omp` runs in a terminal with `omp --version`. If it does not, install it with the [omp quickstart](https://omp.sh/docs/quickstart).
2. If it runs in a terminal but not here, your editor may not see the same `PATH`. Click **Open Settings** and set `omp.cliPath` to the full path of `omp`.
3. Click **Connect** to try again.

If the setting `omp.autoStart` is off, `omp` does not start when the window opens. Click **Connect**, or run **Restart CLI** from the Command Palette. See [How the extension finds omp](../getting-started/installation.md#how-the-extension-finds-omp).

## omp is older than recommended

The extension is built for `omp` 19.4.11. An older version still starts, with a warning that names the version it found, but some features may not work: a command the older omp does not know, such as `/clear` in releases that predate it, fails when you use it. A version too old for the extension can also fail to connect; that error then tells you how to update: `omp update --stable` on the host, or a newer image in container mode.

1. Run `omp --version` in a terminal to see your version.
2. Update a compiled install with `omp update --stable`. In container mode, rebuild the image with a newer omp, or set `omp.container.image` to a newer one.
3. Click **Restart omp** or **Connect** in the chat, or run **Restart CLI** from the Command Palette.

If `omp.cliPath` is set, make sure it points to the updated install and not to an old copy.

## omp fails to start

When `omp` is found but does not come up, the chat shows an error with a restart button. The reason is in the logs; see [Read the logs](#read-the-logs).

- If you set `omp.cliPath`, the extension uses only that path. A wrong path is an error, and no other `omp` is tried. Fix the path, or clear the setting to let the extension find `omp` itself.
- On Windows, `.cmd` and `.bat` wrapper files do not work. Point `omp.cliPath` to the real `omp` program.
- If you pass extra flags with `omp.additionalArgs`, remove them to rule them out.
- If `omp` prints "No models available", it has no model yet. See [Sign-in and models](#sign-in-and-models).

## omp stopped

When `omp` stops while the chat is open, a banner above the input says so. Your conversation and unsent text stay where they are, but the input is read-only and sending is off until `omp` is back.

Click **Restart omp** in the banner. The same saved session opens again. Expand the diagnostic output in the banner to see the last lines `omp` wrote. A restart does not send again any message that was running or waiting; send it again yourself.

The restart affects only that conversation. Other tabs and panes keep running. You can also run **Restart CLI** from the Command Palette. Typing `/restart` does not work while `omp` is stopped. If the restart fails, the banner stays and you can try again.

## A container does not start

When container mode fails to start, the popup shows the cause and the last line of error output when available. omp never starts on your machine instead, and **Restart omp** retries in the same mode.

- **No image or no folder.** Set `omp.container.image`, and open a folder: container mode needs both.
- **Image too old or missing.** Rebuild the image with a recent omp, as in [Build an image](../guides/container-mode.md#build-an-image), and check the image name.
- **Runtime missing or stopped.** Check that `omp.container.runtime` names an installed program, and that Docker Desktop or the Podman machine is running.
- **Mount error.** Fix the entry that the message names. Paths must be absolute or start with `~/`, and cannot contain `:`.
- **Session or working folder not mounted.** Mount the folder, open a workspace folder in the tab, or continue in the clean session that opened.
- **Folder denied on SELinux.** On a Linux host with SELinux, turn on `omp.container.selinuxRelabel` so the container can use the workspace and session folders. It changes their SELinux label on your machine.
- **No login in the container.** The container has its own omp state. Turn on [host credentials](../guides/container-mode.md#share-your-login-with-host-credentials), or set omp up inside it.

### Known container limits

These limits come from the runtimes and the current image. Check them when a container starts but does not behave as expected.

- **Visible folders.** The folders the runtime's virtual machine can see differ by runtime. Podman machine does not share `/tmp`, and Docker Desktop does.
- **Paths with a comma.** A folder whose path contains a comma needs a runtime whose mount option reads quoted fields. Rename the folder if your runtime rejects it.
- **Unmounted paths.** A path you did not mount is missing in the container, or points to a different file there. `/etc/hosts` is one example.
- **Mounting `~/.omp`.** It is safe only on native Linux. Across a virtual machine it risks corrupting omp's databases. On Linux desktops the host credentials also stay encrypted with the host keyring, so the container cannot use them.
- **Running as your user.** With the current image, **User mapping** set to **Your user** leaves no writable home folder and no writable state volume, because the runtime creates both owned by root.
- **Keeping your user ID.** **Keep user ID** runs the container as your user ID and is untested with the current image.
- **The state volume's owner.** The volume needs an owner that the mapped user can write to. Switching an existing installation to **Your user** needs the volume removed or its owner changed.
- **A writable home mount.** Mounting your home folder read-write exposes all of it to the agent, and it does not fix the state volume mounted over `~/.omp`.
- **Changing runtime.** Switching the runtime while container tabs are running is unsupported. Restart those tabs.
- **Rootless Docker on Linux.** Host credentials use the host network. Before Docker Engine 29.5, rootless Docker may not reach it.

## The workspace is not trusted

The agent can run commands, so the extension starts nothing in a folder you have not trusted. The chat view shows a short notice instead of the chat.

Run **Request Workspace Trust** from the Command Palette, or use VS Code's trust prompt, and trust the folder. The chat starts at once without a reload.

## Sign-in and models

The extension does not sign in for you. Models, provider sign-in and API keys are set up in the `omp` CLI, and the extension uses what `omp` has.

- If `omp` has no model, the chat asks you to configure `omp` first. Run `omp` in a terminal, finish its setup, then click the restart button in the chat.
- A wrong or expired key does not show as a separate message. It shows as an agent reply that ended in an error. Fix the key in `omp`, then send the message again.
- Run **Open omp Settings** from the Command Palette to open the `omp` settings in a terminal.

## Dictation does not work

The microphone shows only where omp can reach your microphone and where the text cannot clash with other work. It is not offered:

- **While `omp.dictation.enabled` is off.** This is the default; see [Turn it on](../guides/dictation.md#turn-it-on).
- **While the agent is working.** Wait for the turn to finish, or stop it.
- **While you type.** Dictation fills an empty message box only.
- **In a subagent or side question.** Dictation writes to the main chat.
- **In a remote window**, such as Remote SSH, a dev container or WSL. omp runs on the remote machine, which has no access to your microphone.
- **In container mode.** omp runs in a container, which has no microphone.

A failed dictation shows one popup with omp's reason. Text omp already understood stays in the message box.

| You see | What to do |
| --- | --- |
| Microphone not available: Speech-to-text is disabled | Turn on `stt.enabled` in omp, then click the microphone again. |
| Microphone not available, with another reason | Check that your machine has a microphone and that VS Code may use it. |
| Dictation failed | Recording stopped early. Edit the text that arrived, or dictate again. |
| Stop dictation before moving to another message | You branched or moved in the session tree while omp recorded. Stop the recording, then try again. |

If you switch session while a dictated text is still waiting, the text is dropped instead of landing in the other session.

## Read the logs

The log shows what `omp` wrote and what the extension did, so it is the first place to look when something fails. Run **Show Logs** from the Command Palette to open it. Look at the log before you report a problem.
