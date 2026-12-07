// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { HostSnapshot } from "../../protocol/host-state";
import type { ImageContent, MessageEntry, TextContent, UserMessage } from "../../protocol/omp";
import type { ConversationIntent } from "../../protocol/webview-messages";

let nextEchoId = 0;

/** An intent leaving prepare, with whether its echo changed the transcript. */
export interface PreparedIntent {
  // The intent to forward to the host, carrying the echo id when one was added.
  readonly intent: ConversationIntent;
  // Whether an echo changed the rendered transcript.
  readonly changed: boolean;
}

/**
 * Owns local prompt echoes until the host settles or replaces them.
 */
export class OptimisticTranscript {
  #echoes: MessageEntry[] = [];
  #entries: HostSnapshot["entries"] | undefined;
  #merged: HostSnapshot["entries"] | undefined;

  /**
   * Adds an echo when an intent needs immediate transcript presentation.
   *
   * @param intent the outgoing view intent
   * @param snapshot the current authoritative snapshot
   * @param echo whether prompt echoing is enabled
   * @returns the outgoing intent and whether the transcript changed
   */
  prepare(
    intent: ConversationIntent,
    snapshot: HostSnapshot | undefined,
    echo: boolean,
  ): PreparedIntent {
    // Queued follow-ups appear in the queue instead of the transcript.
    let text: string | undefined;
    let images: readonly ImageContent[] | undefined;
    if (intent.kind === "prompt" && echo && !(snapshot?.isStreaming && !intent.steer)) {
      text = intent.text;
      images = intent.images;
    } else if (intent.kind === "steerQueuedPrompt") {
      text = snapshot?.pendingQueue.find((item) => item.id === intent.id)?.text;
    }
    if (text === undefined || (intent.kind !== "prompt" && intent.kind !== "steerQueuedPrompt")) {
      return { intent, changed: false };
    }

    // Give each local presentation an identity the host can settle.
    const timestamp = Date.now();
    const content: UserMessage["content"] = images?.length
      ? [{ type: "text", text } as TextContent, ...images]
      : text;
    const entry: MessageEntry = {
      type: "message",
      id: `echo-${nextEchoId++}`,
      parentId: null,
      timestamp: new Date(timestamp).toISOString(),
      message: { role: "user", content, timestamp },
    };
    this.#echoes.push(entry);
    this.#merged = undefined;
    return { intent: { ...intent, echoId: entry.id }, changed: true };
  }

  /**
   * Retires only the echo acknowledged by the host.
   *
   * @param id the acknowledged echo identity
   * @returns whether an echo was removed
   */
  settle(id: string): boolean {
    // Ignore acknowledgements that no longer have a local presentation.
    const index = this.#echoes.findIndex((entry) => entry.id === id);
    if (index < 0) {
      return false;
    }

    // Retire the matching entry and invalidate the cached overlay.
    this.#echoes.splice(index, 1);
    this.#merged = undefined;
    return true;
  }

  /**
   * Clears local echoes when the host replaces the transcript.
   */
  reset(): void {
    // Discard the cached overlay along with its pending entries.
    this.#echoes = [];
    this.#entries = undefined;
    this.#merged = undefined;
  }

  /**
   * Overlays pending echoes without modifying authoritative state.
   *
   * @param snapshot the current authoritative snapshot
   * @returns the rendered snapshot, or undefined before the first snapshot
   */
  view(snapshot: HostSnapshot | undefined): HostSnapshot | undefined {
    // A snapshot without pending echoes needs no overlay.
    if (!snapshot || this.#echoes.length === 0) {
      return snapshot;
    }

    // Reuse the overlay while both the host entries and echoes are unchanged.
    if (this.#entries !== snapshot.entries || !this.#merged) {
      this.#entries = snapshot.entries;
      this.#merged = [...snapshot.entries, ...this.#echoes];
    }
    return { ...snapshot, entries: this.#merged };
  }
}
