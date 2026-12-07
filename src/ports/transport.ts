// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { Disposable, RawFrame } from "../protocol/omp";

/**
 * Exit evidence reported by an agent transport.
 */
export type AgentExit = {
  // Process exit status, or null when a signal ended the process.
  readonly code: number | null;
  // Last non-empty stderr lines captured before exit.
  readonly stderrTail: string;
  // Set when the extension stopped the CLI because its output was unusable.
  readonly reason?: "protocol_error";
};

/**
 * Bidirectional frame channel to the omp child process.
 */
export interface AgentTransportPort extends Disposable {
  // True while the child process is running and usable.
  readonly alive: boolean;
  /**
   * Launches the child and readies the transport.
   *
   * @returns resolves when the transport is ready to write
   */
  start(): Promise<void>;
  /**
   * Serializes and writes one logical frame.
   *
   * @param frame the frame to send
   * @returns resolves when the frame is flushed; rejects if the transport is dead
   */
  write(frame: object): Promise<void>;
  /**
   * Enables inbound protocol-v2 chunk decoding immediately before negotiation is written.
   */
  enableProtocolV2(): void;
  /**
   * Subscribes to decoded JSON object frames received from omp.
   *
   * @param listener called with each non-null, non-array frame object
   * @returns unsubscriber
   */
  onFrame(listener: (frame: RawFrame) => void): Disposable;
  /**
   * Subscribes to child exit.
   *
   * @param listener called with the exit code (null when signaled) and stderr tail
   * @returns unsubscriber
   */
  onExit(listener: (info: AgentExit) => void): Disposable;
}
