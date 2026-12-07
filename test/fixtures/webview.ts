// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ConversationIntent, ModelSummary } from "../../src/protocol/webview-messages";
import { HostStore } from "../../src/ui/state/store";
import { readySnapshot } from "./host-state";

/**
 * Builds a catalog entry with the few fields the view reads.
 *
 * @param id the catalog identifier
 * @param name the display name
 * @param provider the provider serving the model
 * @returns a fresh catalog entry
 */
export function model(id: string, name: string, provider = "provider"): ModelSummary {
  return {
    id,
    name,
    provider,
    contextWindow: null,
    reasoning: false,
    cost: { input: 0, output: 0 },
  };
}

/**
 * Creates a real host store that delivers one snapshot and records intents.
 *
 * @param overrides snapshot fields the view under test needs
 * @returns the subscribed store and the intents it sent out
 */
export function recordingStore(
  overrides: Partial<Parameters<typeof readySnapshot>[0]> = {},
): HostStore & {
  sentIntents: ConversationIntent[];
} {
  // Keep subscription and snapshot delivery identical to production.
  const sentIntents: ConversationIntent[] = [];
  const store = new HostStore((intent) => sentIntents.push(intent));
  store.handleMessage({ kind: "snapshot", state: readySnapshot(overrides) });

  return Object.assign(store, { sentIntents });
}
