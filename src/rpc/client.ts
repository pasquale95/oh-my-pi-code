// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  MAX_RPC_FRAME_BYTES,
  MAX_RPC_REASSEMBLED_BYTES,
} from "@oh-my-pi/pi-coding-agent/modes/rpc/rpc-frame";
import { randomUUID } from "node:crypto";
import type { LoggerPort } from "../ports/platform";
import type { AgentExit, AgentTransportPort } from "../ports/transport";
import { errorMessage, errorName, RpcCommandError } from "../protocol/errors";
import { isRecord } from "../protocol/json";
import type {
  Disposable,
  OmpEvent,
  RawFrame,
  RpcCommand,
  RpcExtensionUIResponse,
  RpcHostToolResult,
  RpcHostUriResult,
  RpcResponse,
} from "../protocol/omp";
import { decodeOmpEvent } from "./events";

const HANDSHAKE_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;

// These commands bypass the CLI's serial dispatcher entirely.
const IMMEDIATE_COMMANDS: Partial<Record<RpcCommand["type"], true>> = {
  bash: true,
  predict_word: true,
  live_start: true,
  btw_cancel: true,
};

// These commands start through the serial dispatcher but release it before responding.
const DETACHED_COMMANDS: Partial<Record<RpcCommand["type"], true>> = {
  prompt: true,
  steer: true,
  follow_up: true,
  steer_subagent: true,
  dictation_start: true,
};

/**
 * Every one-way reply frame the host writes without expecting a
 * correlated `response` back — the server never replies to these with
 * anything beyond the next protocol event.
 */
type OneWayResponse = RpcExtensionUIResponse | RpcHostToolResult | RpcHostUriResult;

/**
 * Every RpcResponse member shares `type: "response"` and is discriminated
 * by `command`, not by the outer `type` — so extracting a command's
 * response data means matching on `command`, one layer deeper than
 * RpcCommand's own discriminant.
 */
type ResponseFor<C extends string> = Extract<RpcResponse, { command: C }>;
export type ResponseDataFor<C extends string> =
  ResponseFor<C> extends { data: infer D }
    ? D
    : ResponseFor<C> extends { data?: infer D }
      ? D | undefined
      : undefined;

/**
 * Controls local cancellation and the command's own allowance, excluding CLI queue time.
 */
interface RpcSendOptions {
  // Cancels this caller's wait without cancelling the CLI command.
  readonly signal?: AbortSignal;
  // Limits command processing time after any CLI queue delay.
  readonly timeoutMs?: number;
}

/**
 * An in-flight send() awaiting its correlated response frame.
 */
interface PendingCommand {
  // Resolves the sender's promise with decoded response data.
  resolve(data: unknown): void;
  // Rejects the sender's promise when the command cannot complete.
  reject(error: Error): void;
}

/**
 * Matches a ready frame that advertises exactly the upstream protocol-v2 limits.
 *
 * @param frame a decoded frame from the transport
 * @returns whether protocol v2 can be negotiated safely
 */
function supportsRpcProtocolV2(frame: RawFrame): boolean {
  return (
    frame.type === "ready" &&
    Array.isArray(frame.supportedProtocolVersions) &&
    frame.supportedProtocolVersions.includes(2) &&
    frame.maxFrameBytes === MAX_RPC_FRAME_BYTES &&
    frame.maxReassembledFrameBytes === MAX_RPC_REASSEMBLED_BYTES
  );
}

/**
 * Matches the successful response to this client's protocol-v2 negotiation.
 *
 * @param frame a decoded response frame
 * @param id the negotiation request id
 * @returns whether the response confirms protocol v2
 */
function isNegotiateProtocolResponse(frame: RawFrame, id: string | undefined): boolean {
  return (
    typeof id === "string" &&
    frame.type === "response" &&
    frame.command === "negotiate_protocol" &&
    frame.id === id &&
    frame.success === true &&
    isRecord(frame.data) &&
    frame.data.protocolVersion === 2
  );
}

/**
 * Owns the ready -> negotiate_protocol handshake, id correlation, and the
 * tolerant frame router. Commands issued before the handshake completes
 * are queued, not dropped — a dropped frame is not a missing pixel, it is
 * a hung agent turn. Dialog replies are the exception: omp can wait for
 * one before it acknowledges negotiation, so they are written at once.
 */
export class OmpClient implements Disposable {
  #ready = false;
  #negotiated = false;
  #disposed = false;
  #processExit: AgentExit | undefined;
  #handshakeError: RpcCommandError | undefined;
  #negotiationId: string | undefined;
  #handshakeTimer: NodeJS.Timeout | undefined;
  // Dialogs omp opened before negotiation; while one is open the handshake deadline is paused.
  #startupDialogs = new Set<string>();
  #pendingById = new Map<string, PendingCommand>();
  #serialDeadlines = new Map<string, number>();
  #queuedBeforeReady: Array<() => void> = [];
  #eventListeners = new Set<(event: OmpEvent) => void>();
  #exitListeners = new Set<(info: AgentExit) => void>();
  #frameSubscription: Disposable;
  #exitSubscription: Disposable;

  /**
   * Subscribes to the transport's frames and exit notifications.
   *
   * @param transport the agent transport to read frames from
   * @param logger sink for frame-routing diagnostics
   */
  constructor(
    private readonly transport: AgentTransportPort,
    private readonly logger: LoggerPort,
  ) {
    this.#frameSubscription = transport.onFrame((frame) => this.#handleFrame(frame));
    this.#exitSubscription = transport.onExit((info) => this.#handleExit(info));

    // Bound the entire handshake, including the wait for the CLI's first ready frame.
    this.#armHandshakeTimer();
  }

  /**
   * Starts a full handshake deadline.
   */
  #armHandshakeTimer(): void {
    this.#handshakeTimer = setTimeout(() => this.#handleHandshakeTimeout(), HANDSHAKE_TIMEOUT_MS);
    this.#handshakeTimer.unref();
  }

  /**
   * Pauses the handshake deadline while omp waits for the user to answer a startup dialog.
   *
   * @param event a validated UI request received before negotiation completed
   */
  #trackStartupDialog(event: Extract<OmpEvent, { type: "extension_ui_request" }>): void {
    // A withdrawn dialog no longer holds startup.
    if (event.method === "cancel") {
      this.#settleStartupDialog(event.targetId);

      return;
    }

    // Notifications and status updates need no answer, so they cannot hold startup.
    if (event.method === "notify" || event.method === "setStatus") {
      return;
    }
    this.#startupDialogs.add(event.id);
    clearTimeout(this.#handshakeTimer);
  }

  /**
   * Resumes the handshake deadline once no startup dialog is left open.
   *
   * @param id the answered or withdrawn dialog id
   */
  #settleStartupDialog(id: string): void {
    if (
      this.#startupDialogs.delete(id) &&
      this.#startupDialogs.size === 0 &&
      !this.#negotiated &&
      !this.#isInactive()
    ) {
      this.#armHandshakeTimer();
    }
  }

  /**
   * Identifies a client that has been disposed or received its terminal exit notification.
   *
   * @returns true when the client must stop processing frames and commands
   */
  #isInactive(): boolean {
    return this.#disposed || this.#processExit !== undefined || this.#handshakeError !== undefined;
  }

  /**
   * Rejects all work waiting on the handshake and leaves the client terminal.
   *
   * @param error the terminal handshake error
   */
  #failHandshake(error: RpcCommandError): void {
    // A previous exit or handshake failure has already settled the connection.
    if (this.#isInactive()) {
      return;
    }

    // Keep the failure terminal so late frames cannot revive abandoned requests.
    this.#handshakeError = error;
    clearTimeout(this.#handshakeTimer);
    this.#queuedBeforeReady = [];
    for (const pending of this.#pendingById.values()) {
      pending.reject(error);
    }
    this.#pendingById.clear();
    this.logger.error(error.message);
  }

  /**
   * Fails the connection and abandons queued work when startup stops responding.
   */
  #handleHandshakeTimeout(): void {
    if (this.#isInactive() || this.#negotiated) {
      return;
    }

    // Report which part of startup stalled, then fail all queued work.
    const phase = this.#ready ? "protocol negotiation" : "the ready frame";
    this.#failHandshake(
      new RpcCommandError(
        "handshake_timeout",
        `omp handshake timed out after ${HANDSHAKE_TIMEOUT_MS / 1000}s waiting for ${phase}`,
      ),
    );
  }

  /**
   * Rejects every in-flight command when the transport dies.
   *
   * @param info the child process exit evidence
   */
  #handleExit(info: AgentExit): void {
    if (this.#isInactive()) {
      return;
    }
    this.#processExit = info;
    clearTimeout(this.#handshakeTimer);
    this.#queuedBeforeReady = [];
    // Explain an invalid stream instead of reporting only the signal that ended the child.
    const error = new RpcCommandError(
      "transport_exit",
      info.reason === "protocol_error"
        ? "omp connection closed because of an RPC protocol error"
        : `omp exited with code ${info.code ?? "null"}`,
    );

    // flush all existing commands with an exit error since the transport is gone,
    // so there would be no way to get any response anyway.
    for (const [, pending] of this.#pendingById) {
      pending.reject(error);
    }
    this.#pendingById.clear();
    this.#serialDeadlines.clear();
    for (const listener of this.#exitListeners) {
      // One failing subscriber must not block the others.
      try {
        listener(info);
      } catch (error) {
        this.logger.error(`RPC exit listener failed: ${errorName(error)}`);
      }
    }
  }

  /**
   * Routes one frame: handshake, response correlation, or event fan-out.
   *
   * @param frame the raw decoded frame from the transport
   */
  #handleFrame(frame: RawFrame): void {
    // Ignore frames after disposal, process exit, or a terminal handshake failure.
    if (this.#isInactive()) {
      return;
    }

    // The CLI announces readiness before accepting commands; process that announcement once.
    if (frame.type === "ready") {
      if (this.#ready) {
        return;
      }
      this.#ready = true;

      // Protocol v2 supplies chunking for large messages and requires matching size limits.
      if (!supportsRpcProtocolV2(frame)) {
        this.#failHandshake(
          new RpcCommandError(
            "protocol_negotiation_failed",
            "omp does not advertise the required protocol v2 limits. Update omp with `omp update --stable`, then restart.",
          ),
        );

        return;
      }

      // Enable chunk decoding before writing negotiation, since the CLI can respond immediately.
      // The request id ties the acknowledgement to this handshake.
      const id = randomUUID();
      this.#negotiationId = id;
      this.transport.enableProtocolV2();
      void this.transport
        .write({ id, type: "negotiate_protocol", protocolVersion: 2 })
        .catch((error) =>
          this.#failHandshake(new RpcCommandError("transport_write", errorMessage(error))),
        );

      return;
    }

    // Only a successful, matching acknowledgement releases commands queued during startup.
    if (frame.type === "response" && frame.command === "negotiate_protocol") {
      if (!isNegotiateProtocolResponse(frame, this.#negotiationId)) {
        this.#failHandshake(
          new RpcCommandError(
            "protocol_negotiation_failed",
            "omp protocol v2 negotiation failed. Update omp with `omp update --stable`, then restart.",
          ),
        );

        return;
      }

      this.#negotiated = true;
      clearTimeout(this.#handshakeTimer);
      this.#flushQueue();

      return;
    }

    // Ordinary responses belong to the command waiting on their id.
    if (frame.type === "response") {
      this.#routeResponse(frame);

      return;
    }

    // Validate the envelope before session owners inspect its discriminated payload.
    this.#routeEvent(frame);
  }

  /**
   * Delivers supported events and settles malformed blocking requests at the wire boundary.
   *
   * @param frame raw server event whose payload has not been validated
   */
  #routeEvent(frame: RawFrame): void {
    // Session code receives only known event variants with checked presentation fields.
    const event = decodeOmpEvent(frame, this.logger);
    if (event) {
      // A dialog opened during startup holds omp's negotiation until the user answers it.
      if (!this.#negotiated && event.type === "extension_ui_request") {
        this.#trackStartupDialog(event);
      }
      for (const listener of this.#eventListeners) {
        // One failing subscriber must not block the others or the following frames.
        try {
          listener(event);
        } catch (error) {
          this.logger.error(`RPC event listener failed: ${errorName(error)}`);
        }
      }

      return;
    }

    if (typeof frame.id !== "string") {
      return;
    }

    // Blocking requests must be answered even when their payload cannot be interpreted.
    switch (frame.type) {
      case "host_tool_call":
        this.sendResponse({
          type: "host_tool_result",
          id: frame.id,
          isError: true,
          result: {
            content: [{ type: "text", text: "Invalid host tool request." }],
            isError: true,
          },
        });
        return;
      case "host_uri_request":
        this.sendResponse({
          type: "host_uri_result",
          id: frame.id,
          isError: true,
          error: "Invalid host URI request.",
        });
        return;
      case "extension_ui_request":
        // These methods are notifications; they must not receive a fabricated user answer.
        switch (frame.method) {
          case "cancel":
          case "notify":
          case "setStatus":
          case "setWidget":
          case "setTitle":
          case "set_editor_text":
          case "open_url":
            return;
          default:
            this.sendResponse({ type: "extension_ui_response", id: frame.id, cancelled: true });
        }
    }
  }

  /**
   * Correlates a response frame to its pending send() by id.
   *
   * @param frame a decoded response frame carrying an id field
   */
  #routeResponse(frame: RawFrame): void {
    const id = typeof frame.id === "string" ? frame.id : undefined;
    if (!id) {
      // An uncorrelated response cannot settle a command or be mistaken for a session event.
      this.logger.warn("Ignoring RPC response without an id.");

      return;
    }

    // Even a response to locally abandoned work releases its CLI queue allowance.
    this.#serialDeadlines.delete(id);

    // check if there's a pending command for this id.
    const pending = this.#pendingById.get(id);

    // if no pending command, log as a warning and drop the frame.
    if (!pending) {
      this.logger.warn(`response for unknown id "${id}", dropped`);

      return;
    }
    // A malformed correlated response is a terminal error, not another full timeout.
    if (
      typeof frame.command !== "string" ||
      typeof frame.success !== "boolean" ||
      (frame.success === false && typeof frame.error !== "string")
    ) {
      this.logger.warn("Rejecting malformed RPC response.");
      pending.reject(
        new RpcCommandError("malformed_response", "omp returned a malformed response"),
      );

      return;
    }

    // if instead a pending command exists, reject the command if the frame
    // indicates failure, otherwise resolve it with the frame's data.
    if (frame.success === false) {
      if (typeof frame.error === "string") {
        // Keep omp's error code so callers can tell a deliberate refusal from a failure.
        const code = typeof frame.code === "string" ? frame.code : "command_failed";
        pending.reject(new RpcCommandError(code, frame.error));
      }

      return;
    }
    pending.resolve(frame.data);
  }

  /**
   * Replays commands queued before the handshake completed.
   */
  #flushQueue(): void {
    const queued = this.#queuedBeforeReady;
    this.#queuedBeforeReady = [];

    // clean the queue sending each message.
    // Note that the queue doesn't contain message strings, but functions that send the message.
    for (const send of queued) {
      send();
    }
  }

  /**
   * Adds remaining serial work to a command's response allowance.
   *
   * @param commandType the CLI command's dispatch category
   * @param id the request whose serial allowance is recorded
   * @param timeoutMs the command's own response allowance
   * @returns the bounded wait from dispatch, including earlier serial work
   */
  #responseTimeout(commandType: RpcCommand["type"], id: string, timeoutMs: number): number {
    // Local cancellation cannot cancel CLI work; retain its allowance until response or expiry.
    const now = Date.now();
    let queueDeadline = now;
    for (const [queuedId, deadline] of this.#serialDeadlines) {
      if (deadline <= now) {
        this.#serialDeadlines.delete(queuedId);
      } else {
        queueDeadline = Math.max(queueDeadline, deadline);
      }
    }

    // Match the CLI dispatcher without serializing writes or delaying one-way replies.
    if (Object.hasOwn(IMMEDIATE_COMMANDS, commandType)) {
      return timeoutMs;
    }
    const deadline = queueDeadline + timeoutMs;
    if (!Object.hasOwn(DETACHED_COMMANDS, commandType)) {
      this.#serialDeadlines.set(id, deadline);
    }

    // ponytail: queue budgets are upper bounds; CLI start notifications would permit exact timing.
    return deadline - now;
  }

  /**
   * Commands issued before the handshake completes are queued, not dropped.
   *
   * @param command the command frame to write; `type` selects the response shape
   * @param options optional abort signal and command allowance in milliseconds, excluding CLI queue time
   * @returns the response data for the command's type
   */
  async send<C extends RpcCommand["type"]>(
    command: Extract<RpcCommand, { type: C }>,
    options: RpcSendOptions = {},
  ): Promise<ResponseDataFor<C>> {
    if (this.#isInactive() || !this.transport.alive) {
      throw (
        this.#handshakeError ?? new RpcCommandError("transport_dead", "omp connection is closed")
      );
    }
    const { signal, timeoutMs = REQUEST_TIMEOUT_MS } = options;
    if (signal?.aborted) {
      throw new RpcCommandError("aborted", "command aborted by caller");
    }

    // Reuse a caller-supplied id if present, otherwise mint one so the
    // response can be correlated back to this call's promise.
    const id =
      typeof (command as { id?: unknown }).id === "string"
        ? (command as { id: string }).id
        : randomUUID();
    const stamped = { ...command, id };

    return new Promise<ResponseDataFor<C>>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;

      // Release request-owned resources on every success and failure path.
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        if (this.#pendingById.get(id) === pending) {
          this.#pendingById.delete(id);
        }
      };
      const pending: PendingCommand = {
        resolve: (data) => {
          cleanup();
          resolve(data as ResponseDataFor<C>);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
      };
      const abort = () => {
        pending.reject(new RpcCommandError("aborted", "command aborted by caller"));
      };
      this.#pendingById.set(id, pending);
      signal?.addEventListener("abort", abort, { once: true });

      // Queued cancellation must not send abandoned work when negotiation completes.
      const dispatch = () => {
        if (this.#pendingById.get(id) !== pending) {
          return;
        }

        // Include earlier blocking commands, but never consume budget during the handshake.
        const responseTimeoutMs = this.#responseTimeout(command.type, id, timeoutMs);
        timer = setTimeout(() => {
          this.#serialDeadlines.delete(id);
          pending.reject(
            new RpcCommandError(
              "request_timeout",
              `omp ${command.type} timed out after ${responseTimeoutMs / 1000}s without a response; the command may still complete`,
            ),
          );
        }, responseTimeoutMs);
        timer.unref();
        void this.transport.write(stamped).catch((error) => {
          this.logger.error(`write failed: ${errorMessage(error)}`);
          this.#serialDeadlines.delete(id);
          if (this.#pendingById.get(id) === pending) {
            pending.reject(new RpcCommandError("transport_write", errorMessage(error)));
          }
        });
      };

      if (this.#negotiated || command.type === "negotiate_protocol") {
        dispatch();
      } else {
        this.#queuedBeforeReady.push(dispatch);
      }
    });
  }

  /**
   * Answers an extension_ui_request, host_tool_call, or host_uri_request.
   * Every one of these is a one-way frame — the server never replies to
   * it with a `response`, so unlike send() it has no correlation and no
   * promise: the caller already knows what it decided, it only needs the
   * frame written. Host results wait for the handshake like send() does.
   * Dialog replies are written at once, because omp can hold negotiation
   * until a startup dialog is answered; omp opens dialogs only after `ready`.
   *
   * @param response the one-way reply frame to write
   */
  sendResponse(response: OneWayResponse): void {
    if (this.#isInactive() || !this.transport.alive) {
      return;
    }
    const dispatch = () => {
      void this.transport.write(response).catch((error) => {
        this.logger.error(`write failed: ${errorMessage(error)}`);
      });
    };
    if (response.type === "extension_ui_response") {
      dispatch();
      this.#settleStartupDialog(response.id);
    } else if (this.#negotiated) {
      dispatch();
    } else {
      this.#queuedBeforeReady.push(dispatch);
    }
  }

  /**
   * Subscribes to server-initiated events.
   *
   * @param listener called with every event frame
   * @returns a Disposable that removes the listener
   */
  onEvent(listener: (event: OmpEvent) => void): Disposable {
    this.#eventListeners.add(listener);

    return { dispose: () => this.#eventListeners.delete(listener) };
  }

  /**
   * Subscribes to unexpected process exit for the lifetime of the client.
   *
   * @param listener called once with the transport's exit evidence
   * @returns a disposable that removes the listener
   */
  onExit(listener: (info: AgentExit) => void): Disposable {
    this.#exitListeners.add(listener);

    return { dispose: () => this.#exitListeners.delete(listener) };
  }

  /**
   * Rejects every pending command and detaches from the transport.
   */
  dispose(): void {
    this.#disposed = true;
    clearTimeout(this.#handshakeTimer);
    this.#frameSubscription.dispose();
    this.#exitSubscription.dispose();
    const error = new RpcCommandError("transport_dead", "client disposed");
    for (const [, pending] of this.#pendingById) {
      pending.reject(error);
    }
    this.#pendingById.clear();
    this.#serialDeadlines.clear();
    this.#queuedBeforeReady = [];
    this.#eventListeners.clear();
    this.#exitListeners.clear();
  }
}
