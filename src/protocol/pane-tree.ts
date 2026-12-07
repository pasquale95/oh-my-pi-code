// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { Pane } from "./webview-messages";

/** Smallest share a split gives its first pane, so either side can always be grabbed again. */
export const MIN_PANE_RATIO = 0.1;

/** Largest share a split gives its first pane. */
export const MAX_PANE_RATIO = 1 - MIN_PANE_RATIO;

/** Share a new split gives each of its panes. */
export const EVEN_PANE_RATIO = 0.5;

/**
 * Lists the conversations shown by a pane tree.
 *
 * @param pane the root of the tree
 * @returns the conversation ids of every leaf, first pane before second
 */
export function paneConversationIds(pane: Pane): string[] {
  return pane.kind === "conversation"
    ? [pane.conversationId]
    : [...paneConversationIds(pane.first), ...paneConversationIds(pane.second)];
}
