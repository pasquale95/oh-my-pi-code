// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  MAX_RPC_FRAME_BYTES,
  MAX_RPC_REASSEMBLED_BYTES,
} from "@oh-my-pi/pi-coding-agent/modes/rpc/rpc-frame";
import type { AgentExit, AgentTransportPort } from "../../src/ports/transport";
import type { Disposable, RawFrame } from "../../src/protocol/omp";

/**
 * The `ready` frame the CLI sends first, with protocol v2 fully supported.
 *
 * @returns a fresh ready frame
 */
export function readyFrame(): RawFrame {
  return {
    type: "ready",
    protocolVersion: 1,
    supportedProtocolVersions: [1, 2],
    maxFrameBytes: MAX_RPC_FRAME_BYTES,
    maxReassembledFrameBytes: MAX_RPC_REASSEMBLED_BYTES,
  };
}

/**
 * An in-memory transport: writes are captured, and the test drives the client
 * by calling {@link FakeAgentTransportAdapter.emitFrame} and
 * {@link FakeAgentTransportAdapter.emitExit} directly.
 */
export class FakeAgentTransportAdapter implements AgentTransportPort {
  // True until a test simulates the process exit.
  alive = true;
  // Outbound frames, in write order, waiting for the test to answer them.
  written: object[] = [];
  // Whether the client enabled protocol v2; observable for handshake assertions.
  protocolV2Enabled = false;
  // Whether v2 was enabled before the negotiate frame was written.
  protocolV2EnabledWhenNegotiated = false;
  // Incoming frame subscribers.
  #frameListeners = new Set<(frame: RawFrame) => void>();
  // Process exit subscribers.
  #exitListeners = new Set<(info: AgentExit) => void>();

  /**
   * Starts the simulated transport.
   *
   * @returns an already-resolved start operation
   */
  start(): Promise<void> {
    return Promise.resolve();
  }

  /**
   * Records an outbound frame, noting whether v2 was enabled before negotiation.
   *
   * @param frame the frame the client wants to send
   * @returns an already-resolved write operation
   */
  write(frame: object): Promise<void> {
    // Remember the enablement order the handshake must guarantee.
    if ("type" in frame && frame.type === "negotiate_protocol") {
      this.protocolV2EnabledWhenNegotiated = this.protocolV2Enabled;
    }
    this.written.push(frame);

    return Promise.resolve();
  }

  /**
   * Marks protocol v2 as enabled on the simulated transport.
   */
  enableProtocolV2(): void {
    this.protocolV2Enabled = true;
  }

  /**
   * Subscribes to incoming frames.
   *
   * @param listener the callback to register
   * @returns a disposable that removes the listener
   */
  onFrame(listener: (frame: RawFrame) => void): Disposable {
    this.#frameListeners.add(listener);

    return { dispose: () => this.#frameListeners.delete(listener) };
  }

  /**
   * Subscribes to process exit.
   *
   * @param listener the callback to register
   * @returns a disposable that removes the listener
   */
  onExit(listener: (info: AgentExit) => void): Disposable {
    this.#exitListeners.add(listener);

    return { dispose: () => this.#exitListeners.delete(listener) };
  }

  /**
   * Disposes the simulated transport.
   */
  dispose(): void {}

  /**
   * Delivers an incoming frame to every subscriber.
   *
   * @param frame the frame the simulated CLI sends
   */
  emitFrame(frame: RawFrame): void {
    for (const listener of this.#frameListeners) {
      listener(frame);
    }
  }

  /**
   * Marks the process dead and notifies every exit subscriber.
   *
   * @param code the simulated exit code, or null when signaled
   * @param stderrTail the retained stderr output
   * @param reason why the extension stopped the CLI, when it did
   */
  emitExit(code: number | null, stderrTail = "", reason?: AgentExit["reason"]): void {
    // Change process state before notifying, as a real transport does.
    this.alive = false;
    for (const listener of this.#exitListeners) {
      listener({ code, stderrTail, ...(reason ? { reason } : {}) });
    }
  }
}

/**
 * Returns the outbound frames of one type, in write order.
 *
 * @param transport the transport holding the writes
 * @param type the frame type to keep
 * @returns the matching frames
 */
export function writtenFrames<T extends object>(
  transport: FakeAgentTransportAdapter,
  type: string,
): T[] {
  return transport.written.filter((frame) => "type" in frame && frame.type === type) as T[];
}

/**
 * Returns the oldest outbound frame of one type.
 *
 * @param transport the transport holding the writes
 * @param type the frame type to find
 * @returns the matching frame, or undefined when none was written
 */
function findWrittenFrame<T extends object>(
  transport: FakeAgentTransportAdapter,
  type: string,
): T | undefined {
  return writtenFrames<T>(transport, type)[0];
}

/**
 * Returns the oldest outbound frame of one type, failing the test when absent.
 *
 * @param transport the transport holding the writes
 * @param type the frame type to find
 * @returns the matching frame
 * @throws when no frame of that type was written
 */
export function requireWrittenFrame<T extends object>(
  transport: FakeAgentTransportAdapter,
  type: string,
): T {
  const frame = findWrittenFrame<T>(transport, type);
  if (!frame) {
    throw new Error(`no "${type}" frame was written`);
  }

  return frame;
}

/**
 * Completes the protocol handshake the way the CLI does: announces readiness,
 * then accepts the negotiation the client wrote.
 *
 * @param transport the transport receiving the handshake frames
 * @param options `clearWrites` drops the handshake writes so later assertions
 *   see only post-handshake traffic; the default keeps them
 */
export function driveHandshake(
  transport: FakeAgentTransportAdapter,
  options: { clearWrites?: boolean } = {},
): void {
  // Announce the supported protocol versions.
  transport.emitFrame(readyFrame());

  // Accept the negotiation request the client should have written by now.
  const negotiateFrame = transport.written.find(
    (frame) => "type" in frame && frame.type === "negotiate_protocol",
  );
  if (negotiateFrame && "id" in negotiateFrame) {
    transport.emitFrame({
      id: negotiateFrame.id,
      type: "response",
      command: "negotiate_protocol",
      success: true,
      data: { protocolVersion: 2 },
    });
  }

  // Optionally leave only the post-handshake writes for the assertions.
  if (options.clearWrites) {
    transport.written = [];
  }
}
