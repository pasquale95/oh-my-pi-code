// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { HostSnapshot } from "./host-state";

/** What a conversation is doing, as the tab strip shows it and the close prompt judges it. */
export type TabStatus = "idle" | "running" | "paused" | "needs-you" | "error";

/**
 * Reduces a conversation's state to one status. Several may apply at once and the
 * first of these wins: it needs the user, its connection is unusable, its turn is paused,
 * it is working, otherwise it is idle.
 *
 * @param snapshot the conversation's state, or undefined before the host sent any
 * @returns the status; a conversation without a state yet counts as running
 */
export function tabStatus(snapshot: HostSnapshot | undefined): TabStatus {
  if (!snapshot) {
    return "running";
  }
  // A pending approval, question or generic request waits for the user.
  if (
    snapshot.pendingApprovals.length > 0 ||
    snapshot.pendingAsk !== undefined ||
    snapshot.pendingGenericRequests.length > 0
  ) {
    return "needs-you";
  }
  // These connection states cannot be used until the user acts.
  if (
    snapshot.connectionState === "dead" ||
    snapshot.connectionState === "untrusted" ||
    snapshot.connectionState === "setup" ||
    snapshot.connectionError !== undefined
  ) {
    return "error";
  }
  // A turn the user paused is still open, but does not go on by itself.
  if (snapshot.isStreaming && snapshot.sessionState?.paused) {
    return "paused";
  }
  // A turn, a compaction or handoff, or a connection still coming up or switching session is work in flight.
  return snapshot.isStreaming ||
    snapshot.sessionState?.isCompacting ||
    snapshot.connectionState !== "ready"
    ? "running"
    : "idle";
}
