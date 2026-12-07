// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  MIN_CLI_VERSION,
  type ContainerLaunch,
  type ContainerLauncherPort,
  type ContainerLaunchRequest,
} from "../ports/cli";
import type { LoggerPort } from "../ports/platform";
import { ContainerLaunchError, errorMessage } from "../protocol/errors";
import { isOlderVersion, parseVersion } from "./cli-candidates";
import { buildMountArgs } from "./container-mounts";

const STDERR_TAIL_LINES = 50;

// The finished output of a runtime command.
type CommandResult = {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
};

// A started runtime command: its process ID, unset when the spawn failed, and its outcome.
type RunningCommand = {
  readonly pid: number | undefined;
  readonly result: Promise<CommandResult>;
};

// How often the removal checks whether the process it waits for is gone.
const REMOVE_POLL_SECONDS = 0.2;

// How long the removal waits for a container's attached client to exit before removing it anyway.
const CLIENT_EXIT_WAIT_MS = 5000;

// Waits until the process ID in $1 is gone, when one is given, for at most $4 checks when $4 is
// set, then runs `$2 rm -f $3`.
const REMOVE_SCRIPT = `i=0; while [ -n "$1" ] && kill -0 "$1" 2>/dev/null && { [ -z "$4" ] || [ "$i" -lt "$4" ]; }; do sleep ${REMOVE_POLL_SECONDS}; i=$((i + 1)); done; exec "$2" rm -f "$3"`;

// The label that ties a container to the tab's conversation, so a reopened tab finds its last one.
const CONVERSATION_LABEL = "omp.conversation";

// The runtime's answer for a container that is already gone, such as one `--rm` removed.
const NO_SUCH_CONTAINER_RE = /no such container/i;

/**
 * Builds the error that ends a launch cancelled by its signal.
 *
 * @returns an error named AbortError
 */
function abortError(): Error {
  return new DOMException("The container launch was cancelled.", "AbortError");
}

/**
 * Keeps the last lines of a runtime's error output.
 *
 * @param stderr the full error output
 * @returns the last lines, joined
 */
function tail(stderr: string): string {
  return stderr
    .split("\n")
    .filter((line) => line.length > 0)
    .slice(-STDERR_TAIL_LINES)
    .join("\n");
}

/**
 * Starts a runtime command and collects its output.
 *
 * @param command the runtime program or path
 * @param args the runtime arguments
 * @param options the environment, cancellation signal and kill signal, and whether the command
 * runs in its own process group
 * @returns the process ID and a promise of the exit code and the collected output, which rejects
 * when the command cannot be spawned or the signal aborts
 */
function runCommand(
  command: string,
  args: readonly string[],
  options: {
    readonly env?: NodeJS.ProcessEnv;
    readonly signal?: AbortSignal;
    readonly killSignal?: NodeJS.Signals;
    readonly detached?: boolean;
  } = {},
): RunningCommand {
  const child = spawn(command, args, {
    env: options.env,
    signal: options.signal,
    killSignal: options.killSignal,
    detached: options.detached,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const result = new Promise<CommandResult>((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", reject);

    // After the close, both pipes are drained.
    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });

  return { pid: child.pid, result };
}

/**
 * Resolves once the signal aborts.
 *
 * @param signal the launch's signal
 * @returns a promise that settles on abort, at once when the signal already aborted
 */
async function whenAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
    } else {
      signal.addEventListener("abort", () => resolve(), { once: true });
    }
  });
}

/**
 * Removes a container in a detached process, so the removal outlives the extension host. A
 * container that omp already left was removed by `--rm`, so a "no such container" answer counts
 * as removed.
 *
 * @param runtime the runtime program or path
 * @param target the container ID or name
 * @param afterPid a process to wait for first: the `create` that makes the container, or the
 *   client attached to it
 * @param maxWaitChecks how many times to check that process before removing anyway; no bound when omitted
 * @returns resolves once the runtime confirms the container is gone
 * @throws ContainerLaunchError when the removal cannot start or the runtime reports a failure
 */
async function removeContainer(
  runtime: string,
  target: string,
  afterPid?: number,
  maxWaitChecks?: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    // Nothing waits on the process itself; only its error output is read.
    const child = spawn(
      "sh",
      [
        "-c",
        REMOVE_SCRIPT,
        "sh",
        String(afterPid ?? ""),
        runtime,
        target,
        String(maxWaitChecks ?? ""),
      ],
      { detached: true, stdio: ["ignore", "ignore", "pipe"] },
    );
    child.unref();
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    // Only a clean exit or the runtime's "no such container" confirms the removal.
    const failed = (output: string) =>
      new ContainerLaunchError(
        l10n.t("The container runtime could not remove the container."),
        output,
      );
    child.once("error", (error) => reject(failed(errorMessage(error))));
    child.once("close", (code) => {
      if (code === 0 || NO_SUCH_CONTAINER_RE.test(stderr)) {
        resolve();
      } else {
        reject(failed(tail(stderr)));
      }
    });
  });
}

/**
 * Checks an image with a container runtime and creates the container that runs omp.
 */
export class ProcessContainerLauncherAdapter implements ContainerLauncherPort {
  /**
   * Creates the launcher.
   *
   * @param logger sink for diagnostics; never receives the broker token
   * @param platform the host platform, which decides how the container reaches the broker
   */
  constructor(
    private readonly logger: LoggerPort,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  /**
   * Checks the image's omp version, then creates the container.
   *
   * @param request the container to launch
   * @returns the start invocation and a way to remove the container
   * @throws ContainerLaunchError when the runtime, the image check or the create fails
   * @throws Error named AbortError when the signal aborts
   */
  async launch(request: ContainerLaunchRequest): Promise<ContainerLaunch> {
    const version = await this.#checkVersion(request);
    const name = `omp-${randomBytes(8).toString("hex")}`;
    const args = this.#createArgs(request, name);

    // The token reaches the container through the environment of create, never through argv.
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (request.broker) {
      env.OMP_AUTH_BROKER_TOKEN = request.broker.token;
    }
    // The arguments after the image are omp's; the user's additional ones may hold secrets.
    this.logger.debug(
      `${request.runtime} ${args.slice(0, args.length - request.ompArgs.length).join(" ")}`,
    );

    // Killing the create client does not stop the daemon, so a cancelled create is left to finish
    // and a detached process removes the container by name once it exits. The create client runs
    // in its own process group, so a signal to the extension host's group does not end it early;
    // when the host exits, its pipes close, which only matters after the daemon answered.
    let command: RunningCommand;
    try {
      command = runCommand(request.runtime, args, { env, detached: true });
    } catch (error) {
      throw this.#spawnFailure(request, error);
    }

    // Stop waiting on abort: the launch rejects at once and the cleanup outlives the host.
    let result: CommandResult | undefined;
    try {
      result = await Promise.race([
        command.result,
        whenAborted(request.signal).then(() => undefined),
      ]);
    } catch (error) {
      throw this.#spawnFailure(request, error);
    }
    if (result === undefined) {
      command.result.catch(() => {});
      if (command.pid !== undefined) {
        removeContainer(request.runtime, name, command.pid).catch((error: unknown) => {
          this.logger.warn(`Could not remove the cancelled container: ${errorMessage(error)}`);
        });
      }
      throw abortError();
    }

    // The ID is the last line create prints.
    const id = result.stdout.trim().split("\n").pop()?.trim() ?? "";
    if (result.code !== 0 || id === "") {
      throw new ContainerLaunchError(
        l10n.t("Creating the container from image {0} failed.", request.image),
        tail(result.stderr),
      );
    }

    // The container is started and attached as the omp process; its environment was set at create.
    return {
      name,
      spec: {
        command: request.runtime,
        args: ["start", "-ai", id],
        cwd: request.workingFolder,
        env: {},
        version,
      },
      remove: async (afterPid) =>
        removeContainer(
          request.runtime,
          id,
          afterPid,
          afterPid === undefined ? undefined : CLIENT_EXIT_WAIT_MS / 1000 / REMOVE_POLL_SECONDS,
        ),
    };
  }

  /**
   * Lists every container labelled with a conversation, created and stopped ones included: an old
   * container sits created between its `create` and the daemon handling its `start`.
   *
   * @param runtime the runtime program or path
   * @param conversationId the tab's conversation
   * @param signal cancels the runtime command
   * @returns the container IDs, empty when none is left
   * @throws ContainerLaunchError when the runtime cannot list its containers
   * @throws the abort reason when the signal is cancelled
   */
  async listConversationContainers(
    runtime: string,
    conversationId: string,
    signal: AbortSignal,
  ): Promise<readonly string[]> {
    // Ask the runtime for the IDs only, one per line.
    let result: CommandResult;
    try {
      result = await runCommand(
        runtime,
        ["ps", "--all", "-q", "--filter", `label=${CONVERSATION_LABEL}=${conversationId}`],
        // A stuck read-only query has nothing to flush before it exits.
        { signal, killSignal: "SIGKILL" },
      ).result;
    } catch (error) {
      signal.throwIfAborted();
      throw new ContainerLaunchError(errorMessage(error));
    }
    if (result.code !== 0) {
      throw new ContainerLaunchError(
        l10n.t("The container runtime could not list its containers."),
        tail(result.stderr),
      );
    }

    return result.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
  }

  /**
   * Runs the image's `omp --version` and rejects an image that is unreadable or too old.
   *
   * @param request the container to launch
   * @returns the image's omp version
   * @throws ContainerLaunchError when the check fails or the version is too old
   * @throws Error named AbortError when the signal aborts
   */
  async #checkVersion(request: ContainerLaunchRequest): Promise<string> {
    // The image's entrypoint is omp, so the only argument is --version. There is no timeout:
    // the first run may pull the image.
    let result: CommandResult;
    try {
      const args = ["run", "--rm", request.image, "--version"];
      result = await runCommand(request.runtime, args, {
        signal: request.signal,
      }).result;
    } catch (error) {
      throw this.#spawnFailure(request, error);
    }
    if (result.code !== 0) {
      throw new ContainerLaunchError(
        l10n.t("Checking the omp version in image {0} failed.", request.image),
        tail(result.stderr),
      );
    }

    // Reject an image that does not report an omp version, or reports an old one.
    const version = parseVersion(result.stdout);
    if (version === undefined) {
      throw new ContainerLaunchError(
        l10n.t("Image {0} does not report an omp version.", request.image),
        tail(result.stderr),
      );
    }
    if (isOlderVersion(version, MIN_CLI_VERSION)) {
      throw new ContainerLaunchError(
        l10n.t(
          "omp {0} in image {1} is too old; omp {2} or newer is required.",
          version,
          request.image,
          MIN_CLI_VERSION,
        ),
      );
    }

    return version;
  }

  /**
   * Builds the `create` arguments.
   *
   * @param request the container to launch
   * @param name the container name
   * @returns the runtime arguments; the broker token is not among them
   */
  #createArgs(request: ContainerLaunchRequest, name: string): string[] {
    const args = [
      "create",
      "--rm",
      "-i",
      "--name",
      name,
      "--label",
      `${CONVERSATION_LABEL}=${request.conversationId}`,
      "-e",
      `HOME=${request.home}`,
      "-e",
      "NO_COLOR=1",
      "-e",
      "FORCE_COLOR=0",
      ...buildMountArgs(request.mounts),
    ];

    // Map the container user to the host user when asked.
    if (request.userMapping === "user") {
      // Container mode runs on Linux and macOS only, where both ids exist.
      args.push("--user", `${process.getuid!()}:${process.getgid!()}`);
    } else if (request.userMapping === "keep-id") {
      args.push("--userns=keep-id");
    }
    args.push("-w", request.workingFolder);

    // macOS runtimes run in a VM that reaches the host by name; Linux shares the host network.
    if (request.broker) {
      if (this.platform === "darwin") {
        args.push("-e", `OMP_AUTH_BROKER_URL=http://host.docker.internal:${request.broker.port}`);
      } else {
        args.push(
          "--network",
          "host",
          "-e",
          `OMP_AUTH_BROKER_URL=http://127.0.0.1:${request.broker.port}`,
        );
      }
      args.push("-e", "OMP_AUTH_BROKER_TOKEN");
    }

    return [...args, request.image, ...request.ompArgs];
  }

  /**
   * Turns a spawn failure of a runtime command into the launch error.
   *
   * @param request the container to launch
   * @param error what the spawn rejected with
   * @returns the error to throw
   */
  #spawnFailure(request: ContainerLaunchRequest, error: unknown): Error {
    if (request.signal.aborted) {
      return abortError();
    }
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return new ContainerLaunchError(
        l10n.t(
          "The container runtime `{0}` was not found. Set `omp.container.runtime` to an installed runtime.",
          request.runtime,
        ),
      );
    }

    return new ContainerLaunchError(errorMessage(error));
  }
}
