// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import type { AuthBrokerPort, CliLocatorPort, CliSpec } from "../ports/cli";
import type { LoggerPort } from "../ports/platform";
import { AuthBrokerError, errorMessage } from "../protocol/errors";
import { isRecord } from "../protocol/json";
import { LineSplitter } from "./frames";

const execFileAsync = promisify(execFile);

const STDERR_TAIL_LINES = 50;
const TOKEN_TIMEOUT_MS = 15_000;
// How long the broker may take to print its listening line before the start fails.
const LISTENING_TIMEOUT_MS = 15_000;
const PROBE_TIMEOUT_MS = 5000;
// The broker is started at most twice: the second start covers a token file written by a racing window.
const MAX_STARTS = 2;

// Runs the broker (arguments after `sh`) in the background. The wrapper leads its own process group
// (it is spawned detached), so `kill -TERM 0` stops the broker and anything a launcher script
// started. Closing stdin stops the group, which also covers a killed parent; the wrapper exits when
// the broker does. The wrapper traps TERM so the group signal does not end it before it reports the
// broker's status; a trap is reset in the commands it starts. A background command reads /dev/null
// in a script, so the watcher reads the saved stdin on fd 3; its output goes to /dev/null so it
// never holds the wrapper's pipes open.
const WRAPPER_SCRIPT = [
  "trap : TERM",
  "exec 3<&0",
  '"$@" </dev/null 3<&- &',
  "broker=$!",
  "(cat <&3 >/dev/null 2>&1; kill -TERM 0 2>/dev/null) &",
  "watcher=$!",
  'wait "$broker"',
  "status=$?",
  'kill "$watcher" 2>/dev/null',
  "kill -TERM 0 2>/dev/null",
  'exit "$status"',
].join("\n");

type BrokerEndpoint = { readonly port: number; readonly token: string };

/**
 * Runs `omp auth-broker serve` on the host inside a stdin-watching `sh` wrapper, and reads and
 * checks the bearer token the broker accepts.
 */
export class HostAuthBrokerAdapter implements AuthBrokerPort {
  #wrapper: ChildProcess | undefined;
  #connection: Promise<BrokerEndpoint> | undefined;
  // True once a connection resolved and until the broker exits or is stopped.
  #ready = false;
  // Set by dispose(): the adapter never starts a broker again.
  #disposed = false;

  /**
   * Stores the collaborators; nothing starts until connect().
   *
   * @param locator finds the host omp
   * @param cliPath returns the current `cliPath` setting
   * @param logger sink for diagnostics; never receives the token
   * @param listeningTimeoutMs how long the broker may take to start listening
   */
  constructor(
    private readonly locator: CliLocatorPort,
    private readonly cliPath: () => string,
    private readonly logger: LoggerPort,
    private readonly listeningTimeoutMs = LISTENING_TIMEOUT_MS,
  ) {}

  /**
   * Returns the running broker's endpoint, starting the broker when none runs.
   *
   * @returns the loopback port and the verified bearer token
   * @throws AuthBrokerError when the broker cannot start or rejects the token
   * @throws CliNotFoundError when the host has no omp
   */
  async connect(): Promise<BrokerEndpoint> {
    // A disposed adapter must not leave a broker behind.
    this.#assertLive();

    // Concurrent callers share the one start; a failed start is not cached.
    if (!this.#connection) {
      const attempt = this.#establish().catch((error: unknown) => {
        if (this.#connection === attempt) {
          this.#connection = undefined;
        }
        throw error;
      });
      this.#connection = attempt;
    }

    return this.#connection;
  }

  /**
   * Closes the wrapper's stdin so it stops the broker, and signals its process group as a backstop.
   */
  dispose(): void {
    this.#disposed = true;
    this.#stop();
    this.#connection = undefined;
  }

  /**
   * Starts the broker and checks its token, restarting once when the check answers 401.
   *
   * @returns the verified endpoint
   * @throws AuthBrokerError when the start or the check fails
   */
  async #establish(): Promise<BrokerEndpoint> {
    const spec = await this.locator.locate(this.cliPath());

    // Each start reads the token again: a racing window may have rewritten the token file.
    for (let start = 1; ; start++) {
      // Disposal during an await above or in the previous round ends the start before any spawn.
      this.#assertLive();
      let status: number;
      let endpoint: BrokerEndpoint;
      try {
        const port = await this.#start(spec);
        endpoint = { port, token: await this.#readToken(spec) };
        status = await this.#probe(endpoint);
        this.#assertLive();
      } catch (error) {
        this.#stop();
        throw error;
      }

      // A 200 means the broker accepts the token.
      if (status === 200) {
        this.#ready = true;
        this.logger.info(`auth broker listening on port ${endpoint.port}`);

        return endpoint;
      }

      // Only 401 is worth a second start, and only once.
      this.#stop();
      if (status !== 401 || start >= MAX_STARTS) {
        throw new AuthBrokerError(
          l10n.t("The auth broker rejected the request with status {0}.", status),
        );
      }
      this.logger.warn("auth broker rejected the token; restarting it once");
    }
  }

  /**
   * Spawns the wrapper and waits for the broker's "listening" line.
   *
   * @param spec the host omp
   * @returns the port the broker listens on
   * @throws AuthBrokerError when the wrapper exits or fails before the line appears, or the line
   * does not appear in time
   */
  async #start(spec: CliSpec): Promise<number> {
    return new Promise((resolve, reject) => {
      // The pipes stay open for the broker's life: stdin is the lifetime handle.
      const child = spawn(
        "sh",
        [
          "-c",
          WRAPPER_SCRIPT,
          "sh",
          spec.command,
          ...spec.args,
          "auth-broker",
          "serve",
          "--bind",
          "127.0.0.1:0",
        ],
        {
          cwd: spec.cwd,
          // omp logs the listening line at info level, so an inherited quieter level would hide it.
          env: { ...process.env, ...spec.env, OMP_LOG_LEVEL: "info" },
          stdio: ["pipe", "pipe", "pipe"],
          // Required: the script signals its process group, which must not be the caller's.
          detached: true,
        },
      );
      this.#wrapper = child;
      let listening = false;
      let stderrTail: string[] = [];

      // A broker that never prints the line fails the start; the caller then stops the wrapper.
      const timer = setTimeout(() => {
        reject(
          new AuthBrokerError(
            l10n.t(
              "The auth broker did not start listening within {0} ms.",
              this.listeningTimeoutMs,
            ),
            stderrTail.join("\n"),
          ),
        );
      }, this.listeningTimeoutMs);

      // A closed stdin is the normal way to stop the broker; its write error is not a failure.
      child.stdin.on("error", () => {});

      // omp logs structured lines to stdout when serving. `runServe` in omp's
      // src/cli/auth-broker-cli.ts logs `{"message":"auth-broker listening","url":"http://host:port"}`;
      // omp's types do not declare that line.
      const splitter = new LineSplitter();
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (listening) {
          return;
        }
        try {
          for (const line of splitter.push(chunk)) {
            const port = parseListeningPort(line);
            if (port !== undefined) {
              listening = true;
              clearTimeout(timer);
              resolve(port);

              return;
            }
          }
        } catch (error) {
          reject(
            new AuthBrokerError(
              l10n.t("Reading the auth broker output failed: {0}", errorMessage(error)),
              stderrTail.join("\n"),
            ),
          );
        }
      });

      // Keep the tail for the failure message.
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        this.logger.debug(chunk.trimEnd());
        stderrTail = [...stderrTail, ...chunk.split("\n").filter((line) => line.length > 0)].slice(
          -STDERR_TAIL_LINES,
        );
      });

      child.once("error", (error) => {
        clearTimeout(timer);
        reject(
          new AuthBrokerError(
            l10n.t("Starting the auth broker failed: {0}", error.message),
            stderrTail.join("\n"),
          ),
        );
      });

      // After the exit, the pipes are drained, so the stderr tail is complete.
      child.once("close", (code) => {
        clearTimeout(timer);
        child.stdin.destroy();
        if (this.#wrapper === child) {
          this.#wrapper = undefined;
          if (this.#ready) {
            this.#ready = false;
            this.#connection = undefined;
            this.logger.warn(`auth broker exited with code ${code}`);
          }
        }
        reject(
          new AuthBrokerError(
            l10n.t("The auth broker exited with code {0} before it started listening.", `${code}`),
            stderrTail.join("\n"),
          ),
        );
      });
    });
  }

  /**
   * Reads the bearer token with `omp auth-broker token`.
   *
   * @param spec the host omp
   * @returns the token
   * @throws AuthBrokerError when the command fails or prints nothing
   */
  async #readToken(spec: CliSpec): Promise<string> {
    // Without --json, omp prints the bare token and a newline.
    try {
      const { stdout } = await execFileAsync(spec.command, [...spec.args, "auth-broker", "token"], {
        cwd: spec.cwd,
        env: { ...process.env, ...spec.env },
        timeout: TOKEN_TIMEOUT_MS,
      });
      const token = stdout.trim();
      if (token === "") {
        throw new AuthBrokerError(l10n.t("The auth broker token command printed no token."));
      }

      return token;
    } catch (error) {
      if (error instanceof AuthBrokerError) {
        throw error;
      }
      throw new AuthBrokerError(
        l10n.t("Reading the auth broker token failed: {0}", errorMessage(error)),
      );
    }
  }

  /**
   * Sends one authenticated request to check the token.
   *
   * @param endpoint the broker port and token
   * @returns the HTTP status
   * @throws AuthBrokerError when the broker is unreachable
   */
  async #probe(endpoint: BrokerEndpoint): Promise<number> {
    // `/v1/healthz` skips authentication; omp's broker server (pi-ai auth-broker/server.ts) checks a
    // `Authorization: Bearer` header on every other route, so `/v1/usage/clients` verifies the token.
    try {
      const response = await fetch(`http://127.0.0.1:${endpoint.port}/v1/usage/clients`, {
        headers: { Authorization: `Bearer ${endpoint.token}` },
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      await response.body?.cancel();

      return response.status;
    } catch (error) {
      throw new AuthBrokerError(l10n.t("The auth broker did not answer: {0}", errorMessage(error)));
    }
  }

  /**
   * Rejects work on a disposed adapter.
   *
   * @throws AuthBrokerError after dispose()
   */
  #assertLive(): void {
    if (this.#disposed) {
      throw new AuthBrokerError(l10n.t("The auth broker was stopped."));
    }
  }

  /**
   * Stops the broker: closing stdin makes the wrapper stop it; signalling its process group is the backstop.
   */
  #stop(): void {
    const child = this.#wrapper;
    this.#wrapper = undefined;
    this.#ready = false;
    child?.stdin?.end();
    if (child?.pid !== undefined) {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        // The group is already gone.
      }
    }
  }
}

/**
 * Reads the port from the broker's "listening" log line.
 *
 * @param line one stdout line
 * @returns the port, or undefined when the line is something else
 */
function parseListeningPort(line: string): number | undefined {
  // Cheap filter before parsing every log line.
  if (!line.includes("auth-broker listening")) {
    return undefined;
  }
  try {
    const record: unknown = JSON.parse(line);
    if (isRecord(record) && typeof record.url === "string") {
      const port = Number(new URL(record.url).port);

      return port > 0 ? port : undefined;
    }
  } catch {
    // A non-JSON line is not the one we wait for.
  }

  return undefined;
}
