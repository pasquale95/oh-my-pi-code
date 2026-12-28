// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  MAX_RPC_FRAME_BYTES,
  MAX_RPC_REASSEMBLED_BYTES,
} from "@oh-my-pi/pi-coding-agent/modes/rpc/rpc-frame";
import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeLogger } from "../../test/fakes/logger";
import {
  RECOMMENDED_CLI_VERSION,
  type ContainerLaunch,
  type ContainerLaunchRequest,
} from "../ports/cli";
import type { SettingsStorePort } from "../ports/settings";
import type { WorkspacePort } from "../ports/workspace";
import { ContainerLaunchError } from "../protocol/errors";
import type { ConversationMessage } from "../protocol/webview-messages";
import { ProcessContainerLauncherAdapter } from "../rpc/container-launcher";
import { containerSessionDir } from "../rpc/container-mounts";
import { SettingsRegistry } from "../session/settings-registry-runtime";
import { HostStore } from "../ui/state/store";
import { SessionRuntime } from "./session-runtime";

/** How a test sets up container mode around the fake CLI. */
interface ContainerSetup {
  // Extension settings by manifest key; unset keys use the registry defaults.
  readonly settings?: Readonly<Record<string, unknown>>;
  // The host home folder; the helper's own folder by default.
  readonly home?: string;
  // Where the saved session lives; a host session in the helper's folder by default.
  readonly sessionFile?: string;
  readonly platform?: NodeJS.Platform;
  // Whether the session already has a message, so it is not clean.
  readonly hasEntries?: boolean;
  // Replaces the fake launcher's answer, which by default starts the fake CLI.
  readonly launch?: (request: ContainerLaunchRequest) => Promise<ContainerLaunch>;
  // The session file omp reports once started; the saved session by default.
  readonly reportedSessionFile?: string;
  // Whether saving the selected session fails, leaving the old one saved.
  readonly selectionUpdateFails?: boolean;
  // Virtual window folders, such as a remote repository, listed after the local ones; their paths
  // may match local folders.
  readonly virtualFolders?: readonly string[];
  // Whether the tab starts in a virtual folder, whatever local folder shares its path.
  readonly isWorkingFolderVirtual?: boolean;
  // Replaces the fake removal, which by default confirms at once.
  readonly remove?: (afterPid: number | undefined) => Promise<void>;
  // How long a replacement waits for the previous container's removal.
  readonly containerRemoveTimeoutMs?: number;
  // The version the fake CLI reports, on the host or in the image; the recommended release by default.
  readonly cliVersion?: string;
  // A command the fake CLI rejects as unknown, as an omp that predates it does.
  readonly rejectedCommand?: string;
  // The window's record of warned omp versions; each runtime gets its own by default.
  readonly warnedCliVersions?: Set<string>;
  // Answers the runtime's list of this tab's running containers, call by call; empty by default.
  readonly running?: (
    call: number,
    runtime: string,
    conversationId: string,
    signal: AbortSignal,
  ) => Promise<readonly string[]>;
}

/** Records the working folder the runtime asked for, like the editor adapter does. */
class FakeWorkspace implements WorkspacePort {
  // The folder the agent currently runs in.
  workingFolder: string;
  // Whether that folder lives on the host's file system.
  isWorkingFolderLocal: boolean;

  /**
   * @param folders the local folders open in the window
   * @param workingFolder the folder the agent starts in
   * @param virtual the virtual folders open in the window
   * @param isWorkingFolderLocal whether the starting folder lives on the host's file system
   */
  constructor(
    readonly folders: readonly string[],
    workingFolder: string,
    readonly virtual: readonly string[] = [],
    isWorkingFolderLocal = true,
  ) {
    this.workingFolder = workingFolder;
    this.isWorkingFolderLocal = isWorkingFolderLocal;
  }

  all(): readonly string[] {
    return [...this.folders, ...this.virtual];
  }

  localFolders(): readonly string[] {
    return this.folders;
  }

  virtualFolders(): readonly string[] {
    return this.virtual;
  }

  resolve(path: string): string {
    return path;
  }

  reference(path: string): string {
    return path;
  }

  select(folder: string, isLocal = true): void {
    this.workingFolder = folder;
    this.isWorkingFolderLocal = isLocal;
  }
}

const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    // Wait for a disposed child to release its working folder on Windows.
    const deadline = Date.now() + 3000;
    while (true) {
      try {
        await rm(directory, { recursive: true, force: true });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EBUSY" || Date.now() >= deadline) {
          throw error;
        }
        // The real OS must release the child's working directory before retrying.
        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, 20);
        await promise;
      }
    }
  }
});

/**
 * Writes a fake CLI that records its arguments, answers the handshake, and
 * reports one saved conversation, then starts a runtime over it.
 *
 * @param primaryFolder the folder the agent starts in
 * @param folders every folder open in the window
 * @param resumedFolder the saved session's folder, when the runtime resumes it
 * @param startupDialog whether the CLI opens a dialog after ready and holds every command until it is answered
 * @returns the runtime, its store, and the recorded launches and dialog answers
 */
async function startRuntime(
  primaryFolder: string,
  folders: readonly string[],
  resumedFolder?: string,
  startupDialog = false,
  setup: ContainerSetup = {},
) {
  const directory = await mkdtemp(join(tmpdir(), "omp-folder-"));
  temporaryDirectories.push(directory);
  const argumentsFile = join(directory, "arguments.json");
  const answersFile = join(directory, "answers.jsonl");
  const promptsFile = join(directory, "prompts.txt");
  const sessionFile = setup.sessionFile ?? join(directory, "session.jsonl");
  const cli = join(directory, "cli.ts");
  // The CLI process needs real working directories to spawn in; virtual paths exist locally too.
  for (const folder of [...folders, ...(setup.virtualFolders ?? [])]) {
    await mkdir(folder, { recursive: true });
  }
  await mkdir(dirname(sessionFile), { recursive: true });
  await writeFile(
    sessionFile,
    JSON.stringify({
      type: "session",
      version: 3,
      id: "saved",
      timestamp: "2026-01-01T00:00:00.000Z",
      cwd: resumedFolder ?? primaryFolder,
    }),
  );
  // Each launch appends its cwd, so a replacement is visible in the record.
  await writeFile(
    cli,
    `
    import { appendFileSync } from "node:fs";
    import { createInterface } from "node:readline";
    appendFileSync(${JSON.stringify(argumentsFile)}, JSON.stringify(process.argv) + "\\n");
    const send = (frame) => console.log(JSON.stringify(frame));
    const respond = (frame) => {
      if (frame.type === ${JSON.stringify(setup.rejectedCommand ?? "")}) {
        send({ type: "response", id: frame.id, command: frame.type, success: false, error: "Unknown command: " + frame.type });
        return;
      }
      const data = {
        negotiate_protocol: { protocolVersion: 2 },
        get_state: {
          sessionId: "saved",
          sessionFile: process.env.OMP_REPORTED_SESSION_FILE ?? ${JSON.stringify(setup.reportedSessionFile ?? sessionFile)},
          model: { provider: "provider", id: "model" },
          isStreaming: false,
          messageCount: 0,
        },
        get_entries: { entries: ${JSON.stringify(
          setup.hasEntries
            ? [
                {
                  type: "message",
                  id: "entry-0",
                  parentId: null,
                  timestamp: "2026-01-01T00:00:00.000Z",
                  message: { role: "user", content: "hello", timestamp: 0 },
                },
              ]
            : [],
        )}, leafId: ${setup.hasEntries ? '"entry-0"' : "null"} },
        get_subagents: { subagents: [] },
      };
      send({ type: "response", id: frame.id, command: frame.type, success: true, data: data[frame.type] ?? {} });
    };
    // Like omp, a startup dialog holds every command, negotiation included, until it is answered.
    let held = ${startupDialog} ? [] : undefined;
    createInterface({ input: process.stdin }).on("line", (line) => {
      const frame = JSON.parse(line);
      if (frame.type === "prompt") {
        appendFileSync(${JSON.stringify(promptsFile)}, frame.message + "\\n");
      }
      if (frame.type === "extension_ui_response") {
        appendFileSync(${JSON.stringify(answersFile)}, line + "\\n");
        const queued = held ?? [];
        held = undefined;
        queued.forEach(respond);
      } else if (held) {
        held.push(frame);
      } else {
        respond(frame);
      }
    });
    send({ type: "ready", protocolVersion: 1, supportedProtocolVersions: [1, 2], maxFrameBytes: ${MAX_RPC_FRAME_BYTES}, maxReassembledFrameBytes: ${MAX_RPC_REASSEMBLED_BYTES} });
    if (held) {
      send({ type: "extension_ui_request", id: "startup", method: "select", title: "Profile", options: ["work", "home"] });
    }
  `,
  );

  const workspace = new FakeWorkspace(
    folders,
    primaryFolder,
    setup.virtualFolders,
    !setup.isWorkingFolderVirtual,
  );
  const store = new HostStore();
  // Whether the chat view is listening; a test can detach it and observe what it misses.
  const view = { attached: true, dropped: (_message: ConversationMessage): void => {} };
  const saved: (string | undefined)[] = [];
  // The saved session; an update replaces it, as the workspace state does.
  let selected = resumedFolder ? sessionFile : undefined;
  const settings = new SettingsRegistry({
    read: <T>(key: string) =>
      (setup.settings?.[key] ?? (key === "cliPath" ? process.execPath : undefined)) as T,
    readLevels: () => ({ folderValues: [] }),
    onChange: () => ({ dispose() {} }),
  } as unknown as SettingsStorePort);
  const logger = fakeLogger();
  const infos: string[] = [];
  logger.info = (message) => void infos.push(message);
  const notices: { level: "info" | "warn" | "error"; message: string }[] = [];
  // The fake launcher records each request and starts the fake CLI as the container's omp.
  const container = {
    launches: [] as ContainerLaunchRequest[],
    removed: 0,
    locates: 0,
    // The attached client each removal waits for, unset for a container that never started.
    removalPids: [] as (number | undefined)[],
    // Each time the runtime asked which containers of this tab are left.
    listings: [] as { runtime: string; conversationId: string }[],
  };
  const runtime = new SessionRuntime({
    locator: {
      locate: async () => {
        container.locates++;
        return {
          command: process.execPath,
          args: [cli],
          cwd: workspace.workingFolder,
          env: {},
          version: setup.cliVersion ?? RECOMMENDED_CLI_VERSION,
        };
      },
    },
    warnedCliVersions: setup.warnedCliVersions ?? new Set(),
    containerLauncher: {
      launch: async (request) => {
        container.launches.push(request);
        if (setup.launch) {
          return setup.launch(request);
        }
        return {
          name: "omp-test",
          spec: {
            command: process.execPath,
            args: [cli],
            cwd: request.workingFolder,
            env: {},
            version: setup.cliVersion ?? RECOMMENDED_CLI_VERSION,
          },
          remove: async (afterPid) => {
            container.removed++;
            container.removalPids.push(afterPid);
            await setup.remove?.(afterPid);
          },
        };
      },
      listConversationContainers: async (runtime, conversationId, signal) => {
        container.listings.push({ runtime, conversationId });

        return (
          (await setup.running?.(container.listings.length, runtime, conversationId, signal)) ?? []
        );
      },
    },
    authBroker: { connect: async () => ({ port: 4242, token: "broker-token" }), dispose() {} },
    platform: setup.platform ?? "linux",
    home: setup.home ?? directory,
    containerRemoveTimeoutMs: setup.containerRemoveTimeoutMs,
    isDictationAvailable: true,
    conversationId: "conversation-1",
    settings,
    workspace,
    editor: {
      activeFile: () => undefined,
      isActiveTabAttachable: () => false,
      onActiveFileChanged: () => ({ dispose() {} }),
    } as never,
    hostTools: { definitions: () => [], handle: async () => ({ content: [] }) },
    hostUris: { schemes: () => [], handle: async () => ({ type: "host_uri_result", id: "" }) },
    notifier: {
      info: (message) => void notices.push({ level: "info", message }),
      warn: (message) => void notices.push({ level: "warn", message }),
      error: (message) => void notices.push({ level: "error", message }),
    },
    logger,
    chatView: {
      // A detached view drops messages, as the real chat view does before its script listens.
      post: (message: ConversationMessage) => {
        if (view.attached) {
          store.handleMessage(structuredClone(message));
        } else {
          view.dropped(message);
        }
      },
    } as never,
    selection: {
      get: () => selected,
      update: async (value) => {
        saved.push(value);
        if (setup.selectionUpdateFails) {
          throw new Error("state write failed");
        }
        selected = value;
      },
    },
  });

  return {
    runtime,
    store,
    view,
    workspace,
    saved,
    argumentsFile,
    answersFile,
    promptsFile,
    sessionFile,
    logger,
    infos,
    notices,
    container,
  };
}

test.each([false, true])("all workspace roots remain available (resume=%s)", async (resume) => {
  const directory = await mkdtemp(join(tmpdir(), "omp-folders-"));
  temporaryDirectories.push(directory);
  const repoA = join(directory, "repo-a");
  const repoB = join(directory, "repo-b");
  const { runtime, store, workspace, argumentsFile, sessionFile } = await startRuntime(
    repoA,
    [repoA, repoB],
    resume ? repoB : undefined,
  );
  try {
    await runtime.start();
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    const launches = (await readFile(argumentsFile, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as string[]);
    expect(launches).toHaveLength(1);
    const args = launches[0]!;
    const roots = args.flatMap((arg, index) => (arg === "--add-dir" ? [args[index + 1]] : []));
    expect(roots).toEqual([repoA, repoB]);
    expect(workspace.workingFolder).toBe(resume ? repoB : repoA);
    expect(store.getSnapshot()?.workingFolder).toBe(workspace.workingFolder);
    expect(store.getSnapshot()?.sessionState?.sessionFile).toBe(sessionFile);
    if (resume) {
      expect(args[args.indexOf("--resume") + 1]).toBe(sessionFile);
    }
  } finally {
    runtime.dispose();
  }
});

test("a fake CLI reporting an older version starts and warns once per version", async () => {
  const directory = await mkdtemp(join(tmpdir(), "omp-folders-"));
  temporaryDirectories.push(directory);
  const repoA = join(directory, "repo-a");
  // The tabs of one window share the record of warned versions.
  const warnedCliVersions = new Set<string>();
  const tab = async (cliVersion: string) =>
    startRuntime(repoA, [repoA], undefined, false, { cliVersion, warnedCliVersions });
  const older = await tab("19.0.1");
  const again = await tab("19.0.1");
  const newer = await tab("99.0.0");
  try {
    await older.runtime.start();
    await again.runtime.start();
    await newer.runtime.start();

    expect(older.store.getSnapshot()?.connectionState).toBe("ready");
    const warnings = [older, again, newer].flatMap(({ notices }) =>
      notices.filter((notice) => notice.level === "warn"),
    );
    expect(warnings).toEqual([
      {
        level: "warn",
        message: expect.stringContaining(`omp 19.0.1 is older than ${RECOMMENDED_CLI_VERSION}`),
      },
    ]);
  } finally {
    older.runtime.dispose();
    again.runtime.dispose();
    newer.runtime.dispose();
  }
});

test("a resumed session with a missing directory keeps the launch folder", async () => {
  const directory = await mkdtemp(join(tmpdir(), "omp-folders-"));
  temporaryDirectories.push(directory);
  const repoA = join(directory, "repo-a");
  const { runtime, store, workspace } = await startRuntime(
    repoA,
    [repoA],
    join(directory, "removed-repo"),
  );
  try {
    await runtime.start();
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(workspace.workingFolder).toBe(repoA);
    expect(store.getSnapshot()?.workingFolder).toBe(repoA);
  } finally {
    runtime.dispose();
  }
});

test.each([false, true])(
  "a dialog omp opens while starting is shown and its answer completes startup (view opened late: %s)",
  async (late) => {
    const directory = await mkdtemp(join(tmpdir(), "omp-folders-"));
    temporaryDirectories.push(directory);
    const repoA = join(directory, "repo-a");
    const { runtime, store, view, answersFile } = await startRuntime(
      repoA,
      [repoA],
      undefined,
      true,
    );
    try {
      // Startup waits on the dialog, so the view must show it before the session is ready.
      const shown = Promise.withResolvers<void>();
      view.attached = !late;
      view.dropped = (message) => {
        if (
          message.kind === "delta" &&
          message.delta.kind === "pendingGenericRequests" &&
          message.delta.value.length === 1
        ) {
          shown.resolve();
        }
      };
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot()?.pendingGenericRequests.length === 1) {
          shown.resolve();
        }
      });
      const started = runtime.start();
      await shown.promise;
      unsubscribe();

      // A view that opens while omp already waits rebuilds the dialog from a fresh snapshot.
      if (late) {
        view.attached = true;
        runtime.resendSnapshot();
      }
      expect(store.getSnapshot()?.connectionState).not.toBe("ready");
      expect(store.getSnapshot()?.pendingGenericRequests).toEqual([
        { method: "select", requestId: "startup", title: "Profile", options: ["work", "home"] },
      ]);

      // The user's answer reaches omp, which then acknowledges negotiation and finishes starting.
      await runtime.handleIntent({
        kind: "answerGenericRequest",
        requestId: "startup",
        value: "work",
      });
      await started;
      expect(store.getSnapshot()?.connectionState).toBe("ready");
      expect(store.getSnapshot()?.pendingGenericRequests).toEqual([]);
      const answers = (await readFile(answersFile, "utf8")).trim().split("\n");
      expect(answers.map((line) => JSON.parse(line) as unknown)).toEqual([
        { type: "extension_ui_response", id: "startup", value: "work" },
      ]);
    } finally {
      runtime.dispose();
    }
  },
);

/**
 * Creates a real (symlink-free) temporary folder, since container paths are compared by real path.
 *
 * @returns the folder's real path
 */
async function realTemporaryDirectory(): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "omp-container-")));
  temporaryDirectories.push(directory);

  return directory;
}

/**
 * Reads the arguments of every fake CLI launch.
 *
 * @param argumentsFile the file the fake CLI appends its arguments to
 * @returns one argument list per launch
 */
async function readLaunches(argumentsFile: string): Promise<string[][]> {
  return (await readFile(argumentsFile, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as string[]);
}

/**
 * Reads the value that follows a flag in an argument list.
 *
 * @param args the argument list
 * @param flag the flag
 * @returns the value, or undefined when the flag is absent
 */
function flagValue(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);

  return index < 0 ? undefined : args[index + 1];
}

const IMAGE = { "omp.container.image": "omp:test" };

test("container mode launches omp through the container launcher with the host broker", async () => {
  // Arrange: container mode on, a runtime under `~` and host credentials on.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, argumentsFile, container, infos } = await startRuntime(
    repoA,
    [repoA],
    undefined,
    false,
    {
      home,
      settings: {
        ...IMAGE,
        "omp.container.enabled": true,
        "omp.container.runtime": "~/bin/docker",
        "omp.container.useHostCredentials": true,
      },
    },
  );
  try {
    // Act
    await runtime.start();

    // Assert: the launcher gets the request and its spec runs unchanged; the host CLI is never located.
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.locates).toBe(0);
    expect(container.launches).toHaveLength(1);
    const request = container.launches[0]!;
    const sessionDir = containerSessionDir(home, "docker", repoA);
    expect(request).toMatchObject({
      runtime: join(home, "bin", "docker"),
      image: "omp:test",
      userMapping: "none",
      home,
      workingFolder: repoA,
      broker: { port: 4242, token: "broker-token" },
    });
    expect(flagValue(request.ompArgs, "--cwd")).toBe(repoA);
    expect(flagValue(request.ompArgs, "--session-dir")).toBe(sessionDir);
    expect(request.ompArgs).not.toContain("--resume");
    expect(request.mounts).toContainEqual({
      containerPath: repoA,
      hostPath: repoA,
      flags: ["rw"],
      source: "automatic",
    });
    expect((await stat(sessionDir)).isDirectory()).toBe(true);
    expect((await readLaunches(argumentsFile))[0]).not.toContain("--mode");

    // The snapshot and the output carry the container details, never the token.
    expect(store.getSnapshot()?.container).toEqual({
      isAvailable: true,
      isEnabled: true,
      details: {
        name: "omp-test",
        runtime: join(home, "bin", "docker"),
        image: "omp:test",
        mounts: request.mounts,
        brokerPort: 4242,
      },
    });
    expect(infos).toContain(
      `Container: name=omp-test, runtime=${join(home, "bin", "docker")}, image=omp:test, host broker=127.0.0.1:4242`,
    );
    expect(infos.join("\n")).not.toContain("broker-token");
  } finally {
    runtime.dispose();
  }
});

test("a resumed container session stays in container mode", async () => {
  // Arrange: a saved session under the docker sessions folder, with container mode off.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const sessionFile = join(containerSessionDir(home, "docker", repoA), "saved.jsonl");
  const { runtime, store, container } = await startRuntime(repoA, [repoA], repoA, false, {
    home,
    sessionFile,
    settings: IMAGE,
  });
  try {
    // Act
    await runtime.start();

    // Assert: the session resumes in its own folder inside the container.
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.locates).toBe(0);
    expect(container.launches).toHaveLength(1);
    const { ompArgs } = container.launches[0]!;
    expect(flagValue(ompArgs, "--resume")).toBe(sessionFile);
    expect(flagValue(ompArgs, "--session-dir")).toBe(dirname(sessionFile));
    expect(store.getSnapshot()?.container?.isEnabled).toBe(true);
  } finally {
    runtime.dispose();
  }
});

test("a resumed host session stays on the host", async () => {
  // Arrange: a saved host session, with container mode on.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, container } = await startRuntime(repoA, [repoA], repoA, false, {
    home,
    settings: { ...IMAGE, "omp.container.enabled": true },
  });
  try {
    // Act
    await runtime.start();

    // Assert
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.locates).toBe(1);
    expect(container.launches).toHaveLength(0);
    expect(store.getSnapshot()?.container).toEqual({ isAvailable: true, isEnabled: false });
  } finally {
    runtime.dispose();
  }
});

test("an older omp in the container image warns to rebuild the image, not to run omp update", async () => {
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, notices } = await startRuntime(repoA, [repoA], undefined, false, {
    home,
    settings: { ...IMAGE, "omp.container.enabled": true },
    cliVersion: "19.0.2",
  });
  try {
    await runtime.start();

    // Container mode can add its own warnings, so look only at the version one.
    const warnings = notices.filter((notice) => notice.message.includes("is older than"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.level).toBe("warn");
    expect(warnings[0]!.message).toContain("Rebuild the image");
    expect(warnings[0]!.message).not.toContain("omp update");
  } finally {
    runtime.dispose();
  }
});

test("a container session of another runtime opens a clean container session with a notice", async () => {
  // Arrange: a session saved under podman while the runtime is docker.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const sessionFile = join(containerSessionDir(home, "podman", repoA), "saved.jsonl");
  const { runtime, store, container, notices } = await startRuntime(repoA, [repoA], repoA, false, {
    home,
    sessionFile,
    settings: IMAGE,
  });
  try {
    // Act
    await runtime.start();

    // Assert: a clean docker session, the old file kept, and the user told why.
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.launches).toHaveLength(1);
    const { ompArgs } = container.launches[0]!;
    expect(ompArgs).not.toContain("--resume");
    expect(flagValue(ompArgs, "--session-dir")).toBe(containerSessionDir(home, "docker", repoA));
    expect(notices).toContainEqual({ level: "info", message: expect.stringContaining("podman") });
    expect((await stat(sessionFile)).isFile()).toBe(true);
  } finally {
    runtime.dispose();
  }
});

test("a container session whose folder is not mounted opens a clean container session and says why", async () => {
  // Arrange: a container session recorded in a folder that is no workspace folder.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const outside = join(home, "outside");
  await mkdir(outside);
  const sessionFile = join(containerSessionDir(home, "docker", outside), "saved.jsonl");
  // omp reports the new clean session, which has no header yet.
  const reportedSessionFile = join(containerSessionDir(home, "docker", repoA), "clean.jsonl");
  const { runtime, store, workspace, container, notices } = await startRuntime(
    repoA,
    [repoA],
    outside,
    false,
    { home, sessionFile, reportedSessionFile, settings: IMAGE },
  );
  try {
    // Act
    await runtime.start();

    // Assert: the fallback stays in the container, in the launch folder, and reports the reason.
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.locates).toBe(0);
    expect(container.launches).toHaveLength(1);
    expect(container.launches[0]!.ompArgs).not.toContain("--resume");
    expect(container.launches[0]!.workingFolder).toBe(repoA);
    expect(workspace.workingFolder).toBe(repoA);
    expect(notices).toContainEqual({
      level: "error",
      message: expect.stringContaining(
        `The session folder \`${outside}\` is not mounted in the container`,
      ),
    });
    expect((await stat(sessionFile)).isFile()).toBe(true);
  } finally {
    runtime.dispose();
  }
});

test.each([
  ["a folder the container does not see", "outside", false],
  ["a mounted workspace folder", "repo-b", true],
])(
  "a container session follows the folder omp reports only when mounted: %s",
  async (_name, folderName, isFollowed) => {
    // Arrange: omp reports a session recorded in the given folder.
    const home = await realTemporaryDirectory();
    const repoA = join(home, "repo-a");
    const repoB = join(home, "repo-b");
    const folder = join(home, folderName);
    await mkdir(folder, { recursive: true });
    const reportedSessionFile = join(containerSessionDir(home, "docker", repoA), "other.jsonl");
    await mkdir(dirname(reportedSessionFile), { recursive: true });
    await writeFile(
      reportedSessionFile,
      JSON.stringify({ type: "session", version: 3, id: "other", timestamp: "", cwd: folder }),
    );
    const { runtime, store, workspace } = await startRuntime(
      repoA,
      [repoA, repoB],
      undefined,
      false,
      { home, reportedSessionFile, settings: { ...IMAGE, "omp.container.enabled": true } },
    );
    try {
      // Act
      await runtime.start();

      // Assert: like omp in the container, the tab keeps its folder when the recorded one is not mounted.
      expect(store.getSnapshot()?.connectionState).toBe("ready");
      expect(workspace.workingFolder).toBe(isFollowed ? folder : repoA);
    } finally {
      runtime.dispose();
    }
  },
);

test("container mode without an open folder fails the start and never runs on the host", async () => {
  // Arrange: no folder open in the window.
  const home = await realTemporaryDirectory();
  const { runtime, store, container } = await startRuntime(home, [], undefined, false, {
    home,
    settings: { ...IMAGE, "omp.container.enabled": true },
  });
  try {
    // Act
    await runtime.start();

    // Assert
    expect(store.getSnapshot()?.connectionState).toBe("dead");
    expect(store.getSnapshot()?.connectionError).toContain("Open a folder to use container mode");
    expect(container.locates).toBe(0);
    expect(container.launches).toHaveLength(0);
  } finally {
    runtime.dispose();
  }
});

test("Windows hosts ignore the container setting and log it", async () => {
  // Arrange: container mode on, on a Windows host.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, container, infos } = await startRuntime(
    repoA,
    [repoA],
    undefined,
    false,
    { home, platform: "win32", settings: { ...IMAGE, "omp.container.enabled": true } },
  );
  try {
    // Act
    await runtime.start();

    // Assert
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.locates).toBe(1);
    expect(container.launches).toHaveLength(0);
    expect(infos).toContain("Container mode is not available on Windows; omp runs on the host.");
    expect(store.getSnapshot()?.container).toEqual({ isAvailable: false, isEnabled: false });
  } finally {
    runtime.dispose();
  }
});

test("the container toggle is refused on a session with messages", async () => {
  // Arrange: a host session that already has a message.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, argumentsFile, container, logger } = await startRuntime(
    repoA,
    [repoA],
    undefined,
    false,
    { home, settings: IMAGE, hasEntries: true },
  );
  try {
    await runtime.start();
    expect(store.getSnapshot()?.entries.length).toBeGreaterThan(0);

    // Act
    await runtime.handleIntent({ kind: "setContainerMode", enabled: true });

    // Assert: nothing is relaunched.
    expect(container.launches).toHaveLength(0);
    expect(await readLaunches(argumentsFile)).toHaveLength(1);
    expect(logger.warnings).toContain("Ignored a container mode change: the session is not clean.");
    expect(store.getSnapshot()?.container?.isEnabled).toBe(false);
  } finally {
    runtime.dispose();
  }
});

test("the container toggle relaunches a clean session in the other mode", async () => {
  // Arrange: a clean resumed host session.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, container } = await startRuntime(repoA, [repoA], repoA, false, {
    home,
    settings: IMAGE,
  });
  try {
    await runtime.start();
    expect(container.locates).toBe(1);
    expect(store.getSnapshot()?.isDictationAvailable).toBe(true);

    // Act: switch to the container.
    await runtime.handleIntent({ kind: "setContainerMode", enabled: true });

    // Assert: a clean container session.
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.launches).toHaveLength(1);
    expect(container.launches[0]!.ompArgs).not.toContain("--resume");
    expect(store.getSnapshot()?.container?.isEnabled).toBe(true);
    // A container has no microphone, so the tab offers no dictation.
    expect(store.getSnapshot()?.isDictationAvailable).toBe(false);

    // Act: switch back to the host.
    await runtime.handleIntent({ kind: "setContainerMode", enabled: false });

    // Assert: the container is removed and omp runs on the host again.
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.removed).toBe(1);
    expect(container.locates).toBe(2);
    expect(container.launches).toHaveLength(1);
    expect(store.getSnapshot()?.container).toEqual({ isAvailable: true, isEnabled: false });
    expect(store.getSnapshot()?.isDictationAvailable).toBe(true);
  } finally {
    runtime.dispose();
  }
});

test("a container toggle without an image names the image setting in the error popup", async () => {
  // Arrange: a clean host session and no image set.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, container, notices } = await startRuntime(
    repoA,
    [repoA],
    undefined,
    false,
    {
      home,
    },
  );
  try {
    await runtime.start();

    // Act
    await runtime.handleIntent({ kind: "setContainerMode", enabled: true });

    // Assert: the popup carries the cause, not only a pointer to the output channel.
    expect(store.getSnapshot()?.connectionState).toBe("dead");
    expect(container.launches).toHaveLength(0);
    expect(notices).toContainEqual({
      level: "error",
      message: expect.stringContaining("omp.container.image"),
    });
  } finally {
    runtime.dispose();
  }
});

test.each([false, true])(
  "a restart after a failed container toggle retries in the container (clearing the saved session fails=%s)",
  async (selectionUpdateFails) => {
    // Arrange: a clean resumed host session, and a container launch that fails.
    const home = await realTemporaryDirectory();
    const repoA = join(home, "repo-a");
    const { runtime, store, container, saved } = await startRuntime(repoA, [repoA], repoA, false, {
      home,
      settings: IMAGE,
      selectionUpdateFails,
      launch: async () => {
        throw new Error("create failed");
      },
    });
    try {
      await runtime.start();
      await runtime.handleIntent({ kind: "setContainerMode", enabled: true });
      expect(store.getSnapshot()?.connectionState).toBe("dead");
      expect(saved).toContain(undefined);

      // Act
      await runtime.restart();

      // Assert: the container launch runs again; the host session is not resumed.
      expect(container.launches).toHaveLength(2);
      expect(container.launches[1]!.ompArgs).not.toContain("--resume");
      expect(container.locates).toBe(1);
      expect(store.getSnapshot()?.connectionState).toBe("dead");
    } finally {
      runtime.dispose();
    }
  },
);

test("the container toggle is refused after a failed restart of a session with messages", async () => {
  // Arrange: a host session with a message whose restart fails, so only the retained conversation is left.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, argumentsFile, container, logger } = await startRuntime(
    repoA,
    [repoA],
    undefined,
    false,
    { home, settings: IMAGE, hasEntries: true },
  );
  try {
    await runtime.start();
    await writeFile(join(dirname(argumentsFile), "cli.ts"), "process.exit(3);");
    await runtime.restart();
    expect(store.getSnapshot()?.connectionState).toBe("dead");

    // Act
    await runtime.handleIntent({ kind: "setContainerMode", enabled: true });

    // Assert
    expect(container.launches).toHaveLength(0);
    expect(logger.warnings).toContain("Ignored a container mode change: the session is not clean.");
  } finally {
    runtime.dispose();
  }
});

test("the container toggle refuses a working folder the container does not see", async () => {
  // Arrange: a host session that moved the tab to a folder outside the workspace folders.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const outside = join(home, "outside");
  await mkdir(outside);
  const { runtime, store, workspace, container } = await startRuntime(
    repoA,
    [repoA],
    outside,
    false,
    { home, settings: IMAGE },
  );
  try {
    await runtime.start();
    expect(workspace.workingFolder).toBe(outside);

    // Act
    await runtime.handleIntent({ kind: "setContainerMode", enabled: true });

    // Assert: no container is created for a folder it would create empty.
    expect(container.launches).toHaveLength(0);
    expect(store.getSnapshot()?.connectionState).toBe("dead");
    expect(store.getSnapshot()?.connectionError).toContain(
      `The working folder \`${outside}\` is not mounted in the container`,
    );
  } finally {
    runtime.dispose();
  }
});

test("disposing a started container hands its removal the attached client to wait for", async () => {
  // Arrange
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, container } = await startRuntime(repoA, [repoA], undefined, false, {
    home,
    settings: { ...IMAGE, "omp.container.enabled": true },
  });
  await runtime.start();
  expect(store.getSnapshot()?.connectionState).toBe("ready");

  // Act
  runtime.dispose();

  // Assert: the removal starts during dispose, waiting on the client's process.
  expect(container.removed).toBe(1);
  expect(container.removalPids[0]).toBeNumber();
  expect(container.removalPids[0]).not.toBe(process.pid);
});

test("a container whose launch ends after dispose is removed at once", async () => {
  // Arrange: a launch that only resolves once the tab is gone.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const removals: (number | undefined)[] = [];
  const { runtime } = await startRuntime(repoA, [repoA], undefined, false, {
    home,
    settings: { ...IMAGE, "omp.container.enabled": true },
    launch: async (request) =>
      new Promise<ContainerLaunch>((resolve) => {
        queueMicrotask(() => runtime.dispose());
        request.signal.addEventListener("abort", () =>
          resolve({
            name: "omp-late",
            spec: { command: "", args: [], cwd: repoA, env: {}, version: "19.8.15" },
            remove: async (afterPid) => {
              removals.push(afterPid);
            },
          }),
        );
      }),
  });

  // Act
  await runtime.start();

  // Assert
  expect(removals).toEqual([undefined]);
});

test("a restart launches the new container only after the old one is confirmed gone", async () => {
  // Arrange: a removal the test confirms by hand.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  let confirm = () => {};
  let removalStarted = () => {};
  const started = new Promise<void>((resolve) => {
    removalStarted = resolve;
  });
  const { runtime, store, container } = await startRuntime(repoA, [repoA], undefined, false, {
    home,
    settings: { ...IMAGE, "omp.container.enabled": true },
    remove: async () =>
      new Promise<void>((resolve) => {
        confirm = resolve;
        removalStarted();
      }),
  });
  try {
    await runtime.start();

    // Act: restart, and hold the removal of the old container. Showing that nothing launches
    // meanwhile needs a real pause: a launch that did not wait would run on the file system's clock.
    const restarted = runtime.restart();
    await started;
    await Bun.sleep(50);
    const launchesWhileRemoving = container.launches.length;
    confirm();
    await restarted;

    // Assert
    expect(launchesWhileRemoving).toBe(1);
    expect(container.launches).toHaveLength(2);
    expect(store.getSnapshot()?.connectionState).toBe("ready");
  } finally {
    runtime.dispose();
  }
});

test.each([
  ["the runtime cannot remove it", "could not be removed", false],
  ["the removal hangs", "was not removed in time", true],
])(
  "a restart fails without launching when the old container is not confirmed gone: %s",
  async (_name, reason, hangs) => {
    // Arrange
    const home = await realTemporaryDirectory();
    const repoA = join(home, "repo-a");
    const { runtime, store, container, notices } = await startRuntime(
      repoA,
      [repoA],
      undefined,
      false,
      {
        home,
        settings: { ...IMAGE, "omp.container.enabled": true },
        containerRemoveTimeoutMs: 50,
        remove: async () =>
          hangs
            ? new Promise<void>(() => {})
            : Promise.reject(new ContainerLaunchError("rm failed", "Error: container is busy")),
      },
    );
    try {
      await runtime.start();

      // Act
      await runtime.restart();

      // Assert: no second omp, and the popup names the container.
      expect(container.launches).toHaveLength(1);
      expect(store.getSnapshot()?.connectionState).toBe("dead");
      expect(notices).toContainEqual({
        level: "error",
        message: expect.stringContaining(`The previous container \`omp-test\` ${reason}`),
      });
    } finally {
      runtime.dispose();
    }
  },
);

test("a tab switched to the container forgets its host session when omp keeps the new one outside", async () => {
  // Arrange: a host session saved, and a container omp that reports a session outside the folder.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const outside = join(home, "elsewhere", "session.jsonl");
  let cli = "";
  const { runtime, store, argumentsFile, saved } = await startRuntime(
    repoA,
    [repoA],
    repoA,
    false,
    {
      home,
      settings: IMAGE,
      launch: async (request) => ({
        name: "omp-test",
        spec: {
          command: process.execPath,
          args: [cli],
          cwd: request.workingFolder,
          env: { OMP_REPORTED_SESSION_FILE: outside },
          version: "19.8.15",
        },
        remove: async () => {},
      }),
    },
  );
  cli = join(dirname(argumentsFile), "cli.ts");
  try {
    await runtime.start();

    // Act
    await runtime.handleIntent({ kind: "setContainerMode", enabled: true });

    // Assert: the outside path is never saved, and the host bookmark is gone.
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(saved).not.toContain(outside);
    expect(saved.at(-1)).toBeUndefined();
    expect(saved.length).toBeGreaterThan(0);
  } finally {
    runtime.dispose();
  }
});

test("disposing cancels a container launch in progress", async () => {
  // Arrange: a launch that only ends when it is cancelled.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const launching = Promise.withResolvers<void>();
  const { runtime, container, notices } = await startRuntime(repoA, [repoA], undefined, false, {
    home,
    settings: { ...IMAGE, "omp.container.enabled": true },
    launch: async (request) => {
      launching.resolve();
      const { promise, reject } = Promise.withResolvers<ContainerLaunch>();
      request.signal.addEventListener("abort", () =>
        reject(new DOMException("The launch was cancelled.", "AbortError")),
      );
      return promise;
    },
  });
  const started = runtime.start();
  await launching.promise;

  // Act
  runtime.dispose();
  await started;

  // Assert: the launch saw the cancellation and nothing was reported.
  expect(container.launches[0]!.signal.aborted).toBe(true);
  expect(notices.filter((notice) => notice.level === "error")).toEqual([]);
});

test("the container toggle sent while a resumed session with messages starts is refused", async () => {
  // Arrange: a resumed host session with a message, held at startup by a dialog omp opens.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, argumentsFile, container, logger } = await startRuntime(
    repoA,
    [repoA],
    repoA,
    true,
    { home, settings: IMAGE, hasEntries: true },
  );
  try {
    const started = runtime.start();
    const shown = Promise.withResolvers<void>();
    const unsubscribe = store.subscribe(() => {
      if (store.getSnapshot()?.pendingGenericRequests.length === 1) {
        shown.resolve();
      }
    });
    await shown.promise;
    unsubscribe();

    // Act: toggle while the entries are not loaded yet, then let startup finish.
    const toggled = runtime.handleIntent({ kind: "setContainerMode", enabled: true });
    await runtime.handleIntent({
      kind: "answerGenericRequest",
      requestId: "startup",
      value: "work",
    });
    await started;
    await toggled;

    // Assert: the loaded session has a message, so nothing is relaunched.
    expect(store.getSnapshot()?.entries.length).toBeGreaterThan(0);
    expect(container.launches).toHaveLength(0);
    expect(await readLaunches(argumentsFile)).toHaveLength(1);
    expect(logger.warnings).toContain("Ignored a container mode change: the session is not clean.");
  } finally {
    runtime.dispose();
  }
});

test("a container session in a workspace folder opened through a symlink restores", async () => {
  // Arrange: the workspace folder is a symlink, and omp recorded the path as given.
  const home = await mkdtemp(join(tmpdir(), "omp-container-"));
  temporaryDirectories.push(home);
  const realRepo = join(home, "real-repo");
  const linkedRepo = join(home, "linked-repo");
  await mkdir(realRepo);
  await symlink(realRepo, linkedRepo);
  const sessionFile = join(
    containerSessionDir(home, "docker", await realpath(linkedRepo)),
    "saved.jsonl",
  );
  const { runtime, store, workspace, container, notices } = await startRuntime(
    linkedRepo,
    [linkedRepo],
    linkedRepo,
    false,
    { home, sessionFile, settings: IMAGE },
  );
  try {
    // Act
    await runtime.start();

    // Assert: the session resumes in the folder as given, with no restore failure.
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.launches).toHaveLength(1);
    expect(flagValue(container.launches[0]!.ompArgs, "--resume")).toBe(sessionFile);
    expect(container.launches[0]!.workingFolder).toBe(linkedRepo);
    expect(workspace.workingFolder).toBe(linkedRepo);
    expect(notices.filter((notice) => notice.level === "error")).toEqual([]);
  } finally {
    runtime.dispose();
  }
});

test("mount warnings are shown once when a resumed container launch falls back", async () => {
  // Arrange: a global mount that does not exist, and a resumed session whose launch fails.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const sessionFile = join(containerSessionDir(home, "docker", repoA), "saved.jsonl");
  let launchCount = 0;
  const { runtime, notices } = await startRuntime(repoA, [repoA], repoA, false, {
    home,
    sessionFile,
    settings: { ...IMAGE, "omp.container.globalMounts": [join(home, "missing")] },
    launch: async () => {
      launchCount++;
      throw new Error("create failed");
    },
  });
  try {
    // Act
    await runtime.start();

    // Assert: both launches ran, the warning reached the user once.
    expect(launchCount).toBe(2);
    expect(notices.filter((notice) => notice.level === "warn")).toHaveLength(1);
  } finally {
    runtime.dispose();
  }
});

test("a container session recorded at the real path of a symlinked workspace folder is refused", async () => {
  // Arrange: the window opens the link, but omp recorded the real path, which is not mounted as written.
  const home = await mkdtemp(join(tmpdir(), "omp-container-"));
  temporaryDirectories.push(home);
  const realRepo = join(home, "real-repo");
  const linkedRepo = join(home, "linked-repo");
  await mkdir(realRepo);
  await symlink(realRepo, linkedRepo);
  const sessionFile = join(
    containerSessionDir(home, "docker", await realpath(linkedRepo)),
    "saved.jsonl",
  );
  const { runtime, store, workspace, container, notices } = await startRuntime(
    linkedRepo,
    [linkedRepo],
    realRepo,
    false,
    { home, sessionFile, settings: IMAGE },
  );
  try {
    // Act
    await runtime.start();

    // Assert: a clean container session in the linked folder, and the reason reported.
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.launches).toHaveLength(1);
    expect(container.launches[0]!.ompArgs).not.toContain("--resume");
    expect(container.launches[0]!.workingFolder).toBe(linkedRepo);
    // omp reports the saved session again; the tab still does not move to the unmounted real path.
    expect(workspace.workingFolder).toBe(linkedRepo);
    expect(notices).toContainEqual({
      level: "error",
      message: expect.stringContaining(
        `The session folder \`${realRepo}\` is not mounted in the container`,
      ),
    });
  } finally {
    runtime.dispose();
  }
});

test("a container tab neither saves nor resumes a session omp keeps outside its sessions folder", async () => {
  // Arrange: a container tab whose omp reports a session file on the host, as `--session-dir` can make it.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const reportedSessionFile = join(home, "elsewhere", "session.jsonl");
  const { runtime, store, container, saved, infos } = await startRuntime(
    repoA,
    [repoA],
    undefined,
    false,
    { home, reportedSessionFile, settings: { ...IMAGE, "omp.container.enabled": true } },
  );
  try {
    await runtime.start();
    expect(store.getSnapshot()?.connectionState).toBe("ready");

    // Act
    await runtime.restart();

    // Assert: the file is never saved, and the restart opens a clean session in the container again.
    expect(saved).not.toContain(reportedSessionFile);
    expect(container.locates).toBe(0);
    expect(container.launches).toHaveLength(2);
    expect(container.launches[1]!.ompArgs).not.toContain("--resume");
    expect(
      infos.filter(
        (message) => message === "Ignored an omp session outside the container sessions folder.",
      ),
    ).toHaveLength(1);
  } finally {
    runtime.dispose();
  }
});

test("a container tab restarted after a runtime change opens a clean session with a notice", async () => {
  // Arrange: a container tab whose omp reports a docker session.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const reportedSessionFile = join(containerSessionDir(home, "docker", repoA), "saved.jsonl");
  const settings: Record<string, unknown> = { ...IMAGE, "omp.container.enabled": true };
  const { runtime, store, container, notices } = await startRuntime(
    repoA,
    [repoA],
    undefined,
    false,
    { home, reportedSessionFile, settings },
  );
  try {
    await runtime.start();
    expect(store.getSnapshot()?.connectionState).toBe("ready");

    // Act
    settings["omp.container.runtime"] = "podman";
    await runtime.restart();

    // Assert: a clean podman session in the container, and the user told why.
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.locates).toBe(0);
    expect(container.launches).toHaveLength(2);
    expect(container.launches[1]!.ompArgs).not.toContain("--resume");
    expect(flagValue(container.launches[1]!.ompArgs, "--session-dir")).toBe(
      containerSessionDir(home, "podman", repoA),
    );
    expect(notices).toContainEqual({ level: "info", message: expect.stringContaining("docker") });
  } finally {
    runtime.dispose();
  }
});

test("a tab started in the container from the setting stays there after the setting is turned off", async () => {
  // Arrange: container mode on in the settings when the tab starts.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const settings: Record<string, unknown> = { ...IMAGE, "omp.container.enabled": true };
  const { runtime, store, container } = await startRuntime(repoA, [repoA], undefined, false, {
    home,
    settings,
  });
  try {
    await runtime.start();
    expect(container.launches).toHaveLength(1);

    // Act
    settings["omp.container.enabled"] = false;
    await runtime.restart(true);

    // Assert
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.launches).toHaveLength(2);
    expect(container.locates).toBe(0);
    expect(store.getSnapshot()?.container?.isEnabled).toBe(true);
  } finally {
    runtime.dispose();
  }
});

test.each([
  ["a virtual folder at its own path", "remote"],
  ["a virtual folder at the local working folder's path", "repo-a"],
])(
  "container mode mounts only the local workspace folders and names the virtual ones: %s",
  async (_name, virtualName) => {
    // Arrange: a local working folder and a virtual folder whose path also exists on the host.
    const home = await realTemporaryDirectory();
    const repoA = join(home, "repo-a");
    const virtual = join(home, virtualName);
    const { runtime, store, container, notices } = await startRuntime(
      repoA,
      [repoA],
      undefined,
      false,
      {
        home,
        virtualFolders: [virtual],
        settings: { ...IMAGE, "omp.container.enabled": true },
      },
    );
    try {
      // Act
      await runtime.start();

      // Assert: the local folder alone is mounted, and the virtual one is named.
      expect(store.getSnapshot()?.connectionState).toBe("ready");
      const automatic = container.launches[0]!.mounts.filter(
        (mount) => mount.source === "automatic",
      );
      expect(automatic.map((mount) => mount.hostPath)).toEqual([repoA]);
      expect(notices).toContainEqual({
        level: "warn",
        message: expect.stringContaining(
          `The workspace folder \`${virtual}\` is not a local folder and is not mounted.`,
        ),
      });
    } finally {
      runtime.dispose();
    }
  },
);

test.each([
  ["only the virtual folder is open", false],
  ["a local folder shares its path", true],
])(
  "a virtual working folder fails the container start even when its path exists on the host: %s",
  async (_name, hasLocalTwin) => {
    // Arrange: the tab starts in a virtual folder whose path is also a real local folder.
    const home = await realTemporaryDirectory();
    const remote = join(home, "remote");
    const { runtime, store, container } = await startRuntime(
      remote,
      hasLocalTwin ? [remote] : [],
      undefined,
      false,
      {
        home,
        virtualFolders: [remote],
        isWorkingFolderVirtual: true,
        settings: { ...IMAGE, "omp.container.enabled": true },
      },
    );
    try {
      // Act
      await runtime.start();

      // Assert: nothing runs, in the container or on the host.
      expect(store.getSnapshot()?.connectionState).toBe("dead");
      expect(store.getSnapshot()?.connectionError).toContain(
        `The working folder \`${remote}\` is not a local folder`,
      );
      expect(container.launches).toHaveLength(0);
      expect(container.locates).toBe(0);
    } finally {
      runtime.dispose();
    }
  },
);

test("the container toggle is refused while a first prompt waits for omp", async () => {
  // Arrange: a clean host session.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, argumentsFile, promptsFile, container, logger } = await startRuntime(
    repoA,
    [repoA],
    undefined,
    false,
    { home, settings: IMAGE },
  );
  try {
    await runtime.start();

    // Act: toggle before omp has admitted the first prompt.
    const prompted = runtime.handleIntent({ kind: "prompt", text: "hello", echoId: "echo-1" });
    await runtime.handleIntent({ kind: "setContainerMode", enabled: true });
    await prompted;

    // Assert: nothing is relaunched and the prompt reaches omp.
    expect(container.launches).toHaveLength(0);
    expect(await readLaunches(argumentsFile)).toHaveLength(1);
    expect(logger.warnings).toContain("Ignored a container mode change: the session is not clean.");
    expect(await readFile(promptsFile, "utf8")).toBe("hello\n");
  } finally {
    runtime.dispose();
  }
});

test("a container create failure names the runtime's last output line in the popup", async () => {
  // Arrange: the runtime refuses to pull the image.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, notices } = await startRuntime(repoA, [repoA], undefined, false, {
    home,
    settings: { ...IMAGE, "omp.container.enabled": true },
    launch: async () => {
      throw new ContainerLaunchError(
        "Creating the container from image omp:test failed.",
        "Trying to pull omp:test...\nError: pull access denied for omp\n",
      );
    },
  });
  try {
    // Act
    await runtime.start();

    // Assert
    expect(notices).toContainEqual({
      level: "error",
      message: expect.stringContaining(
        "Creating the container from image omp:test failed: Error: pull access denied for omp",
      ),
    });
  } finally {
    runtime.dispose();
  }
});

test("a CLI that cannot be spawned shows an error popup", async () => {
  // Arrange: the container's start command does not exist.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, notices } = await startRuntime(repoA, [repoA], undefined, false, {
    home,
    settings: { ...IMAGE, "omp.container.enabled": true },
    launch: async (request) => ({
      name: "omp-test",
      spec: {
        command: join(home, "missing-runtime"),
        args: [],
        cwd: request.workingFolder,
        env: {},
        version: "19.8.15",
      },
      remove: async () => {},
    }),
  });
  try {
    // Act
    await runtime.start();

    // Assert
    expect(store.getSnapshot()?.connectionState).toBe("dead");
    expect(notices).toContainEqual({
      level: "error",
      message: expect.stringContaining("startup failed"),
    });
  } finally {
    runtime.dispose();
  }
});

test("omp exiting before it is ready names its last error line in the popup", async () => {
  // Arrange: omp prints its reason and exits before the handshake.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, argumentsFile, notices } = await startRuntime(
    repoA,
    [repoA],
    undefined,
    false,
    { home },
  );
  await writeFile(
    join(dirname(argumentsFile), "cli.ts"),
    'console.error("loading config"); console.error("fatal: bad config"); process.exit(3);',
  );
  try {
    // Act
    await runtime.start();

    // Assert
    expect(store.getSnapshot()?.connectionState).toBe("dead");
    expect(notices).toContainEqual({
      level: "error",
      message: expect.stringContaining(": fatal: bad config"),
    });
  } finally {
    runtime.dispose();
  }
});

test.each([
  ["an older host omp", false, "19.0.1", "omp update --stable"],
  ["an older image", true, "19.0.1", "Rebuild the image"],
  ["the recommended omp", false, RECOMMENDED_CLI_VERSION, undefined],
] as const)(
  "a startup that fails after the handshake with %s gives the matching update advice",
  async (_case, inContainer, cliVersion, advice) => {
    // Arrange: omp negotiates protocol v2, then rejects the first startup command it does not know.
    const home = await realTemporaryDirectory();
    const repoA = join(home, "repo-a");
    const { runtime, store, notices } = await startRuntime(repoA, [repoA], undefined, false, {
      home,
      cliVersion,
      rejectedCommand: "set_event_filter",
      ...(inContainer ? { settings: { ...IMAGE, "omp.container.enabled": true } } : {}),
    });
    try {
      // Act
      await runtime.start();

      // Assert: the failure keeps omp's error and adds advice only for an older omp.
      const error = store.getSnapshot()?.connectionError ?? "";
      const popup = notices.find((notice) => notice.level === "error")?.message ?? "";
      expect(store.getSnapshot()?.connectionState).toBe("dead");
      expect(error).toContain("Unknown command: set_event_filter");
      for (const message of [error, popup]) {
        if (advice) {
          expect(message).toContain(advice);
        } else {
          expect(message).not.toContain("omp update");
          expect(message).not.toContain("Rebuild the image");
        }
      }
    } finally {
      runtime.dispose();
    }
  },
);

test("the host and the container warnings for one omp version both show", async () => {
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const warnedCliVersions = new Set<string>();
  const host = await startRuntime(repoA, [repoA], undefined, false, {
    home,
    cliVersion: "19.0.1",
    warnedCliVersions,
  });
  const inContainer = await startRuntime(repoA, [repoA], undefined, false, {
    home,
    cliVersion: "19.0.1",
    warnedCliVersions,
    settings: { ...IMAGE, "omp.container.enabled": true },
  });
  try {
    await host.runtime.start();
    await inContainer.runtime.start();

    const versionWarning = (notices: { level: string; message: string }[]) =>
      notices.filter((notice) => notice.message.includes("is older than"));
    expect(versionWarning(host.notices)).toEqual([
      { level: "warn", message: expect.stringContaining("omp update --stable") },
    ]);
    expect(versionWarning(inContainer.notices)).toEqual([
      { level: "warn", message: expect.stringContaining("Rebuild the image") },
    ]);
  } finally {
    host.runtime.dispose();
    inContainer.runtime.dispose();
  }
});

test("an older omp without a model keeps the configuration message, with no update advice", async () => {
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, argumentsFile } = await startRuntime(repoA, [repoA], undefined, false, {
    home,
    cliVersion: "19.0.1",
  });
  await writeFile(
    join(dirname(argumentsFile), "cli.ts"),
    'console.error("no models available"); process.exit(1);',
  );
  try {
    await runtime.start();

    expect(store.getSnapshot()?.connectionError).toBe(
      "omp has no model configured. Configure omp separately, then restart.",
    );
  } finally {
    runtime.dispose();
  }
});

test("omp without a model shows the configuration notice, not an error popup", async () => {
  // Arrange: omp exits because no model is configured.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, argumentsFile, notices } = await startRuntime(
    repoA,
    [repoA],
    undefined,
    false,
    { home },
  );
  await writeFile(
    join(dirname(argumentsFile), "cli.ts"),
    'console.error("no models available"); process.exit(1);',
  );
  try {
    // Act
    await runtime.start();

    // Assert
    expect(store.getSnapshot()?.connectionState).toBe("dead");
    expect(notices.filter((notice) => notice.level === "error")).toEqual([]);
    expect(notices).toContainEqual({
      level: "info",
      message: expect.stringContaining("omp has no model configured"),
    });
  } finally {
    runtime.dispose();
  }
});

test("a reopened tab launches only after its previous container is gone, and asks once", async () => {
  // Arrange: the runtime still lists the tab's container the first time it is asked.
  const home = await realTemporaryDirectory();
  const repoA = join(home, "repo-a");
  const { runtime, store, container } = await startRuntime(repoA, [repoA], undefined, false, {
    home,
    settings: { ...IMAGE, "omp.container.enabled": true },
    running: async (call) => (call === 1 ? ["old123"] : []),
  });
  try {
    // Act
    await runtime.start();
    await runtime.restart();

    // Assert: two answers before the first launch, none before the restart's own wait.
    expect(store.getSnapshot()?.connectionState).toBe("ready");
    expect(container.listings).toEqual([
      { runtime: "docker", conversationId: "conversation-1" },
      { runtime: "docker", conversationId: "conversation-1" },
    ]);
    expect(container.launches).toHaveLength(2);
    expect(container.launches[0]!.conversationId).toBe("conversation-1");
  } finally {
    runtime.dispose();
  }
});

test.each([
  [
    "the container is still there at the bound",
    "The previous container `old123` of this tab is still there",
    "lists",
  ],
  ["the runtime cannot list its containers", "Error: cannot connect to the daemon", "fails"],
] as const)(
  "a reopened tab fails its start without launching when %s",
  async (_name, message, answer) => {
    // Arrange
    const home = await realTemporaryDirectory();
    const repoA = join(home, "repo-a");
    const { runtime, store, container, notices } = await startRuntime(
      repoA,
      [repoA],
      undefined,
      false,
      {
        home,
        settings: { ...IMAGE, "omp.container.enabled": true },
        containerRemoveTimeoutMs: 0,
        running: async () => {
          if (answer === "fails") {
            throw new ContainerLaunchError("ps failed", "Error: cannot connect to the daemon");
          }

          return ["old123"];
        },
      },
    );
    try {
      // Act
      await runtime.start();

      // Assert
      expect(store.getSnapshot()?.connectionState).toBe("dead");
      expect(container.launches).toHaveLength(0);
      expect(notices).toContainEqual({ level: "error", message: expect.stringContaining(message) });
    } finally {
      runtime.dispose();
    }
  },
);

test.each(["timeout", "tab close"] as const)(
  "a hung container listing process is stopped on %s without launching a container",
  async (stop) => {
    // Run the real launcher against a listing process that ignores SIGTERM.
    const home = await realTemporaryDirectory();
    const repo = join(home, "repo");
    const command = join(home, "runtime");
    await writeFile(
      command,
      "#!/bin/sh\nif [ $# = 0 ]; then exit; fi\ntrap '' TERM\necho $$ > \"$0.pid\"\nexec sleep 30\n",
    );
    await chmod(command, 0o755);
    // macOS can hold back a new executable for seconds on its first run, so take that run here.
    execFileSync(command);
    const launcher = new ProcessContainerLauncherAdapter(fakeLogger());
    const { runtime, container, notices } = await startRuntime(repo, [repo], undefined, false, {
      home,
      settings: {
        ...IMAGE,
        "omp.container.enabled": true,
        "omp.container.runtime": command,
        "omp.container.globalMounts": [],
      },
      containerRemoveTimeoutMs: stop === "timeout" ? 1000 : 10_000,
      running: async (_call, runtime, conversationId, signal) =>
        launcher.listConversationContainers(runtime, conversationId, signal),
    });

    // Wait for the process to publish its PID before closing the tab or letting startup time out.
    const started = runtime.start();
    let pid = 0;
    try {
      for (let attempt = 0; pid === 0 && attempt < 100; attempt++) {
        pid = Number(await readFile(`${command}.pid`, "utf8").catch(() => ""));
        if (pid === 0) {
          await Bun.sleep(10);
        }
      }
      expect(pid).toBeGreaterThan(0);
      if (stop === "tab close") {
        runtime.dispose();
      }

      // Check the actual process, not just the error returned to the caller.
      let probeError: string | undefined;
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          process.kill(pid, 0);
        } catch (error) {
          probeError = (error as NodeJS.ErrnoException).code;
          break;
        }
        await Bun.sleep(10);
      }
      expect(probeError).toBe("ESRCH");
      pid = 0;
      await started;
      expect(container.launches).toHaveLength(0);
      if (stop === "timeout") {
        expect(notices).toContainEqual({
          level: "error",
          message: expect.stringContaining("did not answer"),
        });
      } else {
        expect(notices).toEqual([]);
      }
    } finally {
      runtime.dispose();
      if (pid > 0) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // The process has already exited.
        }
      }
    }
  },
);
