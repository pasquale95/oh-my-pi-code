# Container mode

How the extension runs omp in a Docker or Podman container: the launch flow and its cleanup, where the container's state lives, how the host login reaches it, and what the mounts do not limit. The user view is in the [container mode guide](../guides/container-mode.md).

The container is a second way to start the same omp process. The protocol, the session state and the chat view do not change.

## Table of contents <!-- omit in toc -->

- [Two launch paths](#two-launch-paths)
- [Launch flow](#launch-flow)
- [Cleanup](#cleanup)
- [Session mode](#session-mode)
- [State split](#state-split)
- [Mounts](#mounts)
- [Broker lifecycle](#broker-lifecycle)
- [Token handshake](#token-handshake)
- [Failures](#failures)
- [Limits of the boundary](#limits-of-the-boundary)

## Two launch paths

The session runtime picks how to start omp from the mode of the conversation, and the rest of the extension sees one omp process either way.

```mermaid
flowchart LR
    S[Session runtime] -->|host mode| L[CLI locator]
    S -->|container mode| K[Container launcher]
    L --> P[omp process]
    K --> P
    P <-->|JSON lines over stdio| S
```

- The launcher sits behind a port, like the locator, so the session runtime is tested with a fake.
- The runtime is a program name or path with no detection: every flag the extension uses works in both Docker and Podman.
- On Windows hosts the container path is never taken, and the output channel says so.

## Launch flow

Each start runs three steps: a version check, a `create`, and a `start -ai` that becomes the omp process.

```mermaid
sequenceDiagram
    participant S as Session runtime
    participant K as Container launcher
    participant R as Runtime
    participant C as Container

    S->>K: start (mode, working folder, mounts)
    K->>R: run --rm image --version
    R-->>K: version, or the stderr to show
    K->>R: create --rm -i --name omp-random, mounts, env, image, omp args
    R-->>K: container ID
    K->>R: start -ai ID
    R->>C: omp --mode rpc-ui
    C-->>S: RPC frames on stdout
    S-->>C: RPC frames on stdin
```

- **Version check.** It runs on every start, so a rebuilt image under the same tag is checked. It has no short timeout, because the first run can pull the image, and it is cancelled when the tab closes. Any runtime failure stops the start. An omp older than the recommended release starts with a warning that asks for a newer image.
- **Create.** The container gets a random name per launch. The extension passes no host environment itself except the home folder and the colour variables; variables the runtime adds from its own configuration, such as Docker or Podman proxy settings, still reach the container. The omp arguments follow the image: the same ones as in host mode, plus the user's additional arguments.
- **Start.** The process the extension owns is the runtime's attached start. Its stdin and stdout carry the RPC frames, exactly like the host binary.
- **Folders.** A window with no folder fails the start, and so does a working folder that does not exist or that the container would not see at the same path. The launcher never falls back to the home folder, and never adds a mount for the working folder.

## Cleanup

Disposing a launch removes its container from a detached process, so closing a tab, closing the window or reloading it leaves no container behind. A started container first gets the same graceful shutdown as omp on the host. A crashed extension host disposes nothing, so its container stays until it is removed by hand.

```mermaid
flowchart TD
    D[Dispose] --> Q{Container state}
    Q -->|create still running| W[Detached process waits for create to exit]
    W --> RMN[rm -f name]
    Q -->|created, never started| RM[rm -f ID]
    Q -->|started| S[Close omp's input]
    S --> T[SIGTERM after 2 s, forwarded by the runtime]
    T --> K[Kill the attached client after 2 s more]
    S --> WC[Detached process waits a bounded time for the client to exit]
    WC --> RM
    RMN --> E{Answer}
    RM --> E
    E -->|removed or no such container| OK[Done]
```

- A started container runs as an attached client. Closing its input lets omp finish and exit, and the runtime forwards the SIGTERM that follows to omp. Killing the client after that stops only the client, not the container, so the removal is the safety net.
- The detached removal starts at dispose, because a closing window runs no later callback. It waits for the attached client a bounded time and then removes the container anyway.
- Killing the `create` client does not stop the runtime's daemon, which can still create the container. The launch stops waiting at once, and the detached process removes the container only after `create` exits, which closes that gap even when the extension host exits first.
- A container that omp already left was removed by the run option, so a "no such container" answer is fine.
- Each launch has its own name, so a cleanup can never remove the container of a restart.
- A restart or a mode switch launches nothing until the runtime confirms the previous container is gone, so two omp processes never write the same session. The wait is bounded; a failed or late removal fails the start, naming the container, and the next start tries the removal again. Closing a tab or the window waits for none of this.
- A tab reopened after a window reload waits, within the same bound, until no container carrying its conversation label is left, created or stopped ones included, before it starts. Closing the tab or reaching the deadline cancels the check. This holds per tab; it is not a lock between windows.

## Session mode

A session keeps the mode it started in, and the mode is derived from where its file lives, so nothing extra is stored.

- Container sessions live in a folder per runtime and per working folder, apart from host sessions, so a session picker lists only one mode.
- The extension host refuses a mode switch on a session that is not clean. A switch from the header toggle restarts omp with a clean session. When that start fails, a restart retries in the chosen mode and never resumes the session of the other mode.
- A saved session whose runtime differs from the current one opens a clean container session with a notice, and keeps the old file.
- A tab keeps the mode of its first launch, so a restart after the container setting changes stays in that mode. After a window reload with no saved session to resume, the tab reads the setting again, because its mode is not saved.
- The mode and the container details are part of the host snapshot, so a window reload restores them.

Every container launch checks that the container sees its working folder at the same path. Restoring a container session runs the same check on the working folder recorded in the session before adopting it.

```mermaid
flowchart TD
    A[Restore a container session] --> B{Folder exists on the host and can be entered?}
    B -->|no| F[Fail: folder not mounted]
    B -->|yes| P{Path as written lies under a bind mount of the same host path?}
    P -->|no| F
    P -->|yes| C{Deepest mount containing its real path is a bind mount of the same host path?}
    C -->|no| F
    C -->|yes| OK[Adopt the session]
    F --> N[Open a clean container session and show the reason]
```

The old session file is kept. On a restart, the failure goes to the process-exit banner instead.

## State split

The container's omp state and its sessions are stored in different places, because only one of them must be visible from the host.

```mermaid
flowchart LR
    subgraph Host
        SD["Sessions folder per runtime and working folder"]
        WS[Workspace folders]
    end
    subgraph Container
        V[("State volume over the omp home folder")]
        SM[Sessions folder, same path]
        WM[Workspace, same path]
    end
    SD <-->|bind mount| SM
    WS <-->|bind mount| WM
```

| Data | Where it lives | Why |
| --- | --- | --- |
| Settings, models, databases, logs | A named volume over the container's omp home folder | The host's omp databases are never opened, and a database on a bind mount across a virtual machine can be corrupted |
| Session files | A host folder bind-mounted at the same path | The extension lists, restores and removes sessions from the host, so it needs them there |

- The sessions folder is created by the extension when it does not exist, and is passed to omp as its session folder.
- The host home path is passed as the container's home, so absolute paths inside and outside agree.
- Mounting the omp home folder from the host is allowed and unsafe except on native Linux.

## Mounts

Mounts are built from plain setting values by pure functions, then merged by container path before the runtime sees them.

- The workspace folders, the sessions folder and the state volume are always added, writable.
- The priority when two mounts share a path is project, then global, then automatic.
- Entries with no flags, or only `ro` and `rw`, use the long mount form, which fails when the source is missing. Any other flag uses the short form, because Docker accepts those flags only there.
- The long form is a comma list, so a source or target field is quoted only when it holds a comma, a double quote or a line break. Some older runtimes reject quoted fields, so a path with a comma needs a runtime that reads them.
- With the SELinux relabel setting on, the automatic binds use the short form with `rw,z`, so a workspace or session path containing `:` is rejected. User entries are left as written.
- Project mounts are read per settings level, so a folder value never hides the workspace value.

## Broker lifecycle

When host credentials are on, the window owns one host auth broker, and containers reach it over HTTP. This avoids sharing the host's databases, which SQLite cannot do safely across a virtual machine.

```mermaid
sequenceDiagram
    participant X as Extension window
    participant W as sh wrapper
    participant B as omp auth-broker
    participant C as Container

    X->>W: spawn, stdin kept open
    W->>B: serve on 127.0.0.1, random port
    B-->>X: listening line with the port
    X->>B: token handshake
    X->>C: create with broker URL and token env
    Note over X,W: window closes, VS Code crashes: stdin closes
    W->>B: stop
```

- The broker starts for the first container tab that needs it and is stopped when the window closes. It runs with the host omp found by the locator, so omp must be installed on the host.
- The wrapper stops the broker when its stdin closes, which also covers a VS Code crash. It exits when the broker exits, so a broker that fails at start is reported at once.
- On macOS the container reaches the broker through the runtime's host name. On Linux the container uses the host network and the loopback address.
- A host that already uses a remote broker is out of scope: the local broker serves the local store.

## Token handshake

The token that opens the broker API cannot come from that API, so the extension reads it from the host omp and verifies it before any container starts.

```mermaid
sequenceDiagram
    participant X as Extension
    participant H as Host omp
    participant B as Broker

    X->>H: auth-broker token
    H-->>X: token
    X->>B: one authenticated request
    alt accepted
        B-->>X: ok
    else rejected (401)
        X->>B: restart the broker once
        X->>H: auth-broker token
        X->>B: one authenticated request
    end
```

- The health route skips authentication, so it cannot verify a token.
- Two windows starting their first broker at the same moment can write different tokens to the token file. The second start reads the file once it is stable.
- If the check still fails, the start fails.
- The token is passed to the container as an environment variable with no value in the `create` command, taken from the `create` process's own environment, so it never appears in a command line or a log.

## Failures

Startup failures appear in the chat. The popup shows the cause and, when available, the last line of error output. Nothing falls back to the host.

| Failure | Result |
| --- | --- |
| No image, no folder, missing working folder | The start fails with a message that names the fix |
| Missing image, stopped daemon, missing runtime | The start fails with the runtime's output |
| Image with an older omp | The start goes on with a warning; if omp then fails, the error suggests a newer image |
| Mount parse error | The start fails and names the entry |
| Missing mount source or workspace folder | The entry is skipped with a warning, and the start goes on |
| Host omp missing with host credentials on, broker failure | The start fails through the same path |
| Session folder not mounted | The restore falls back to a clean container session |

## Limits of the boundary

Mounts limit what the container's file system holds, not what omp can ask the editor to do.

- The editor tools run in the extension host, so omp can still read the selection, the diagnostics of any host path and the debug state, and open host files, also outside the mounts.
- A container with writable host mounts is not a complete security boundary.
- Host credentials give the container full read and write access to the host credential store, and on Linux, host-network access. They are an explicit opt-in.
- Project mounts apply once the workspace is trusted, like any workspace setting.
