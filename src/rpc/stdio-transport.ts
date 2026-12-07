// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { RpcFrameDecoder } from "@oh-my-pi/pi-coding-agent/modes/rpc/rpc-frame";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { CliSpec } from "../ports/cli";
import type { LoggerPort } from "../ports/platform";
import type { AgentExit, AgentTransportPort } from "../ports/transport";
import { CliLaunchError, errorMessage, errorName } from "../protocol/errors";
import { isRecord } from "../protocol/json";
import type { Disposable, RawFrame } from "../protocol/omp";
import { encodeFrame, LineSplitter } from "./frames";

const STDERR_TAIL_LINES = 50;
const SIGKILL_ESCALATION_MS = 2000;
// How long the CLI may take to shut down by itself after its input ends.
const STDIN_CLOSE_GRACE_MS = 2000;
const EXIT_DRAIN_MS = 250;

/**
 * Spawns the CliSpec's child process, splits stdout into lines, and
 * reassembles rpc_chunk sequences. This is the only file that touches
 * child_process directly — session/ and ide/ go through this port.
 */
export class StdioAgentTransportAdapter implements AgentTransportPort {
  // Params starting with # are JS private fields. The difference with
  // TypeScript only-private fields (e.g. `private child`) is that such
  // property is then lost in the transpiled JS. # no.
  #child: ChildProcessWithoutNullStreams | undefined;
  #isDead = false;
  // Set once input is closed: nothing more can be written, even while the child still runs.
  #closing = false;
  #lineSplitter = new LineSplitter();
  #chunkDecoder = new RpcFrameDecoder();
  #protocolV2Enabled = false;
  #protocolFailed = false;
  #frameListeners = new Set<(frame: RawFrame) => void>();
  #exitListeners = new Set<(info: AgentExit) => void>();
  #stderrTail: string[] = [];
  #exitPublished = false;
  #drainTimer: NodeJS.Timeout | undefined;

  /**
   * Stores the launch spec and logger; spawning happens in start().
   *
   * @param spec the CLI launch specification
   * @param logger sink for transport diagnostics
   */
  constructor(
    private readonly spec: CliSpec,
    private readonly logger: LoggerPort,
  ) {
    // Note: in TypeScript when you specify an access modifier (private, public, protected)
    // in the constructor parameters, it automatically creates and initializes a class
    // property with that name.
    // That's why you don't see here:
    // this.spec = spec;
  }

  /**
   * True while the child process is running and not disposed.
   *
   * @returns whether the transport can still send and receive frames
   */
  get alive(): boolean {
    return !this.#isDead && !this.#closing && !this.#protocolFailed && this.#child !== undefined;
  }

  /**
   * The process ID of the spawned child.
   *
   * @returns the ID, or undefined before the spawn or when it failed
   */
  get pid(): number | undefined {
    return this.#child?.pid;
  }

  /**
   * Spawns the CLI child and resolves on its `spawn` event.
   *
   * @returns resolves once the child reports spawn; rejects with
   * CliLaunchError plus the stderr tail on launch failure
   */
  async start(): Promise<void> {
    return new Promise((resolve, reject) => {
      // We spawn "omp" as child process with stdin/stdout/stderr wired
      // to the parent (i.e. VSCode).
      // In this way we can write in the child stdin and listen to both outputs.
      let child: ChildProcessWithoutNullStreams;
      try {
        child = spawn(this.spec.command, [...this.spec.args], {
          cwd: this.spec.cwd,
          env: { ...process.env, ...this.spec.env },
          shell: false,
          // "pipe" is a concept from OS class.
          // pipe(fd) in C means that we make the file descriptor "fd"
          // available in both the parent and child processes.
          // Child and parent can then write/read from such fd and basically
          // communicate. Here we do the same for stdin, stdout and stderr.
          // The array is positional: [stdio, stdout, stderr].
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (error) {
        reject(new CliLaunchError(errorMessage(error), ""));

        return;
      }

      // Save the child reference (which contains e.g. pid, status, etc...)
      this.#child = child;

      // "error" is a special event that a ChildProcess object emits if there is an
      // issue in bootstrapping it.
      // There are overall these possible events: ("spawn", "error", "exit", "close", "disconnect", "message")
      child.once("error", (error) => {
        this.logger.error(`spawn failed: ${error.message}`);
        reject(new CliLaunchError(error.message, this.#stderrTail.join("\n")));
      });

      // Stdin can emit its own error before the child exit arrives, even with a write callback.
      child.stdin.on("error", (error) => {
        this.logger.warn(`omp stdin failed: ${errorMessage(error)}`);
        this.dispose();
      });

      // Setup chunk collector for stdout. Whenever child.stdout emits the event
      // "data", we can read a new chunk from it.
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        this.#handleStdout(chunk);
      });

      // Same for stderr
      // Note that we log the "omp" stderr as "INFO" level because in --mode rpc
      // the stderr is used for all logs, not just errors.
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        this.logger.info(chunk.trimEnd());
        this.#pushStderrTail(chunk);
      });

      child.once("spawn", () => {
        resolve();
      });

      // Publish terminal state after draining pipes, bounded if descendants retain them.
      child.once("exit", (code) => {
        this.#isDead = true;
        this.#drainTimer = setTimeout(() => this.#publishExit(code), EXIT_DRAIN_MS);
      });
      child.once("close", (code) => this.#publishExit(code));
    });
  }

  /**
   * Publishes exit evidence once after output drains or its deadline expires.
   *
   * @param code the child process exit code, or null when signaled
   */
  #publishExit(code: number | null): void {
    // Only the first close notification or drain deadline may publish the exit.
    if (this.#exitPublished) {
      return;
    }
    this.#exitPublished = true;
    this.#isDead = true;
    clearTimeout(this.#drainTimer);

    // Share the exit status and the stderr collected before publication.
    const info: AgentExit = {
      code,
      stderrTail: this.#stderrTail.join("\n"),
      ...(this.#protocolFailed ? { reason: "protocol_error" as const } : {}),
    };
    for (const listener of this.#exitListeners) {
      try {
        listener(info);
      } catch (error) {
        this.logger.error(`RPC exit listener failed: ${errorName(error)}`);
      }
    }
  }

  /**
   * Keeps the last STDERR_TAIL_LINES non-empty stderr lines.
   *
   * @param chunk the raw stderr text received
   */
  #pushStderrTail(chunk: string): void {
    this.#stderrTail.push(...chunk.split("\n").filter((line) => line.length > 0));

    // preserve last STDERR_TAIL_LINES to save memory
    if (this.#stderrTail.length > STDERR_TAIL_LINES) {
      // In JS negative index count from the end,
      // i.e: -5 means take the last 5 elements.
      this.#stderrTail = this.#stderrTail.slice(-STDERR_TAIL_LINES);
    }
  }

  /**
   * Stops the CLI after its output can no longer be interpreted.
   *
   * @param diagnostic a fixed explanation; never frame contents
   */
  #failProtocol(diagnostic: string): void {
    // Ignore repeat failures while the child is already shutting down.
    if (this.#protocolFailed) {
      return;
    }
    this.#protocolFailed = true;
    this.logger.error(`protocol error: ${diagnostic}`);
    this.dispose();
  }

  /**
   * Splits stdout into lines, reassembles chunks, and fans frames out.
   *
   * @param chunk the raw stdout text received
   */
  #handleStdout(chunk: string): void {
    // A failed protocol is terminal; do not process more output while the child exits.
    if (this.#protocolFailed) {
      return;
    }

    // Oversized lines are terminal, including when no newline has arrived yet.
    let lines: string[];
    try {
      lines = this.#lineSplitter.push(chunk);
    } catch (error) {
      this.#failProtocol(errorMessage(error));

      return;
    }

    // Each line in the stdout is a full JSON (remember that omp follows ndJSON).
    for (const line of lines) {
      // if line is empty, skip it
      if (!line.trim()) {
        continue;
      }

      // Parse each JSONL line without logging its contents if it is malformed.
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        this.logger.warn("dropped non-JSON stdout line");
        continue;
      }
      // Chunks are valid only once negotiation begins; stop the child otherwise.
      if (isRecord(parsed) && parsed.type === "rpc_chunk" && !this.#protocolV2Enabled) {
        this.#failProtocol("rpc chunk received before protocol negotiation");

        return;
      }

      // The upstream decoder checks chunk ordering and sizes, then returns the complete frame.
      // It returns undefined while a contiguous chunk sequence is still being assembled.
      // A rejected sequence means a logical frame was lost, so the stream is no longer trustworthy.
      let decoded: object | undefined;
      try {
        decoded = this.#chunkDecoder.push(parsed);
      } catch {
        this.#failProtocol("invalid rpc frame sequence");

        return;
      }
      // An incomplete sequence has no logical frame to deliver yet.
      if (decoded === undefined) {
        continue;
      }
      // Only object frames can be routed by the client.
      if (!isRecord(decoded)) {
        this.#failProtocol("decoded RPC frame is not an object");

        return;
      }

      // Deliver the reassembled frame to each subscriber in arrival order.
      for (const listener of this.#frameListeners) {
        // One failing subscriber must not block the others or the following lines.
        try {
          listener(decoded);
        } catch (error) {
          this.logger.error(`RPC frame listener failed: ${errorName(error)}`);
        }
      }
    }
  }

  /**
   * Writes one encoded frame line to the child's stdin.
   *
   * @param frame the frame to serialize and write
   * @returns resolves when the write callback reports success
   */
  async write(frame: object): Promise<void> {
    if (!this.alive || !this.#child) {
      throw new Error("cannot write to a dead transport");
    }
    const line = encodeFrame(frame);
    await new Promise<void>((resolve, reject) => {
      this.#child?.stdin.write(line, (error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }
  /**
   * Enables protocol-v2 chunk decoding immediately before negotiation is written.
   */
  enableProtocolV2(): void {
    this.#protocolV2Enabled = true;
  }

  /**
   * Subscribes to decoded inbound frames.
   *
   * @param listener called with each complete frame
   * @returns a Disposable that removes the listener
   */
  onFrame(listener: (frame: RawFrame) => void): Disposable {
    this.#frameListeners.add(listener);

    return { dispose: () => this.#frameListeners.delete(listener) };
  }

  /**
   * Subscribes to process exit notifications.
   *
   * @param listener called once with the exit code and stderr tail
   * @returns a Disposable that removes the listener
   */
  onExit(listener: (info: AgentExit) => void): Disposable {
    this.#exitListeners.add(listener);

    return { dispose: () => this.#exitListeners.delete(listener) };
  }

  /**
   * Ends the child's input after every queued write, so the CLI reads each reply and shuts
   * down by itself; SIGTERM and then SIGKILL follow only if it is still running. No-op when dead.
   */
  dispose(): void {
    const child = this.#child;
    if (!child || this.#isDead || this.#closing) {
      return;
    }
    this.#closing = true;
    child.stdin.end();

    // Stop a CLI that does not exit on end of input, then one that ignores SIGTERM.
    const termTimer = setTimeout(() => {
      if (!this.#isDead) {
        child.kill("SIGTERM");
      }
    }, STDIN_CLOSE_GRACE_MS);
    const killTimer = setTimeout(() => {
      if (!this.#isDead) {
        child.kill("SIGKILL");
      }
    }, STDIN_CLOSE_GRACE_MS + SIGKILL_ESCALATION_MS);
    child.once("exit", () => {
      clearTimeout(termTimer);
      clearTimeout(killTimer);
    });
  }
}
