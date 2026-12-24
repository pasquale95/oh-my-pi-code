// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { HostDelta } from "../protocol/host-state";
import type { Disposable } from "../protocol/omp";
import type { ConversationMessage } from "../protocol/webview-messages";

/**
 * Deltas whose newest value replaces every older one. The CLI can send them
 * once per token, so they are held and sent at most once per frame. A
 * side-question topic is held per topic id, so one topic never replaces another.
 */
const COALESCED_DELTA_KINDS: Partial<Record<HostDelta["kind"], true>> = {
  streamingMessage: true,
  activeTools: true,
  subagentStreamingMessage: true,
  subagentActiveTools: true,
  btwTopic: true,
  // An extension can set its status or a widget on every text update.
  statusLine: true,
  widgets: true,
};

/**
 * How long a coalesced delta waits before it is sent: about one screen frame.
 */
const DELTA_FLUSH_MS = 16;

/**
 * Fans a state delta out to every attached webview listener. Per-token deltas
 * keep only their newest value until the next frame; any other delta first
 * sends the held ones, so the webview sees every change in order.
 *
 * It also fans out one-off webview messages, which are replies to a single
 * request rather than a change in session state.
 */
export class StatePublisher {
  #deltaListeners = new Set<(delta: HostDelta) => void>();
  #outboundListeners = new Set<(message: ConversationMessage) => void>();
  /**
   * Newest per-token delta of each coalesced kind (and topic id), waiting for the next frame.
   */
  #heldDeltas = new Map<string, HostDelta>();
  #flushTimer: NodeJS.Timeout | undefined;

  /**
   * Fans a state delta out to every attached webview listener. Per-token deltas
   * keep only their newest value until the next frame; any other delta first
   * sends the held ones, so the webview sees every change in order.
   *
   * @param delta the state change to broadcast
   */
  emit(delta: HostDelta): void {
    if (COALESCED_DELTA_KINDS[delta.kind]) {
      this.#heldDeltas.set(
        delta.kind === "btwTopic" ? `btwTopic:${delta.value.id}` : delta.kind,
        delta,
      );
      this.#flushTimer ??= setTimeout(() => this.flush(), DELTA_FLUSH_MS);
      return;
    }
    this.flush();
    for (const listener of this.#deltaListeners) {
      listener(delta);
    }
  }

  /**
   * Sends every held per-token delta now and stops the pending frame timer.
   */
  flush(): void {
    clearTimeout(this.#flushTimer);
    this.#flushTimer = undefined;
    for (const delta of this.#heldDeltas.values()) {
      for (const listener of this.#deltaListeners) {
        listener(delta);
      }
    }
    this.#heldDeltas.clear();
  }

  /**
   * Drops the held deltas of the conversation being left without notifying listeners.
   * Extension statuses and widgets do not belong to it, so theirs still go out with the next flush.
   */
  discardHeld(): void {
    for (const [key, delta] of this.#heldDeltas) {
      if (delta.kind !== "statusLine" && delta.kind !== "widgets") {
        this.#heldDeltas.delete(key);
      }
    }
  }

  /**
   * Sends a one-off webview message.
   *
   * @param message message that does not change state
   */
  outbound(message: ConversationMessage): void {
    for (const listener of this.#outboundListeners) {
      listener(message);
    }
  }

  /**
   * Adds a state-delta listener.
   *
   * @param listener receives published state deltas
   * @returns removes the listener
   */
  onDelta(listener: (delta: HostDelta) => void): Disposable {
    this.#deltaListeners.add(listener);
    return { dispose: () => this.#deltaListeners.delete(listener) };
  }

  /**
   * Adds a one-off-message listener.
   *
   * @param listener receives outbound messages
   * @returns removes the listener
   */
  onOutbound(listener: (message: ConversationMessage) => void): Disposable {
    this.#outboundListeners.add(listener);
    return { dispose: () => this.#outboundListeners.delete(listener) };
  }

  /** Releases listeners and scheduled state. */
  dispose(): void {
    clearTimeout(this.#flushTimer);
    this.#heldDeltas.clear();
    this.#deltaListeners.clear();
    this.#outboundListeners.clear();
  }
}
