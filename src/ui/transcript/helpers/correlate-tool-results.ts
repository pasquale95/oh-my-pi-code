// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { SessionEntry, ToolResultMessage } from "../../../protocol/omp";

/**
 * Maps a toolCallId to the toolResult message that answers it, scanning
 * every entry once. Pure and framework-free so it's tier-1 testable
 * without any DOM — the actual rendering (ToolCard) just looks up into
 * this map by id.
 *
 * @param entries the session entries to scan
 * @returns map of toolCallId to its toolResult message
 */
export function correlateToolResults(
  entries: readonly SessionEntry[],
): Map<string, ToolResultMessage> {
  const results = new Map<string, ToolResultMessage>();
  for (const entry of entries) {
    if (entry.type !== "message") {
      continue;
    }
    if (entry.message.role !== "toolResult") {
      continue;
    }
    results.set(entry.message.toolCallId, entry.message);
  }

  return results;
}
