// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { HostSnapshot } from "../../protocol/host-state";
import type { Layout, Pane, WebviewIntent } from "../../protocol/webview-messages";
import { ConversationStores } from "./conversation-stores";

const SNAPSHOT = { connectionState: "ready", entries: [] } as unknown as HostSnapshot;

function layoutOf(...ids: string[]): Layout {
  return {
    tabs: ids.map((id) => ({
      id: `tab-${id}`,
      root: { kind: "conversation", conversationId: id },
      focusedConversationId: id,
    })),
    selectedTabId: `tab-${ids[0]}`,
  };
}

test("stores follow the layout: created for new conversations, disposed when they leave", () => {
  const stores = new ConversationStores(() => {});
  stores.handleMessage({ kind: "layout", layout: layoutOf("a", "b") });
  const a = stores.get("a");
  expect(a).toBeDefined();
  expect(stores.get("b")).toBeDefined();

  // A kept conversation keeps its store; a closed one loses it.
  stores.handleMessage({ kind: "layout", layout: layoutOf("a", "c") });
  expect(stores.get("a")).toBe(a);
  expect(stores.get("b")).toBeUndefined();
  expect(stores.get("c")).toBeDefined();
});

test("a split tab keeps a store for every pane, and closing one pane disposes only its store", () => {
  const stores = new ConversationStores(() => {});
  const split = (first: Pane, second: Pane, id: string): Pane => ({
    kind: "split",
    id,
    direction: "right",
    ratio: 0.5,
    first,
    second,
  });
  const leaf = (conversationId: string): Pane => ({ kind: "conversation", conversationId });
  const layoutWith = (root: Pane, focusedConversationId: string): Layout => ({
    tabs: [{ id: "tab", root, focusedConversationId }],
    selectedTabId: "tab",
  });

  // A nested tree shows three conversations.
  stores.handleMessage({
    kind: "layout",
    layout: layoutWith(split(leaf("a"), split(leaf("b"), leaf("c"), "inner"), "outer"), "a"),
  });
  const [a, b] = [stores.get("a"), stores.get("b")];
  expect(stores.get("c")).toBeDefined();

  // Collapsing the inner split drops its closed side and keeps the survivors' stores.
  stores.handleMessage({
    kind: "layout",
    layout: layoutWith(split(leaf("a"), leaf("b"), "outer"), "a"),
  });
  expect(stores.get("a")).toBe(a);
  expect(stores.get("b")).toBe(b);
  expect(stores.get("c")).toBeUndefined();
});

test("an envelope reaches only the store it names and unknown ids are ignored", () => {
  const stores = new ConversationStores(() => {});
  stores.handleMessage({ kind: "layout", layout: layoutOf("a", "b") });

  stores.handleMessage({
    kind: "conversation",
    conversationId: "b",
    message: { kind: "snapshot", state: SNAPSHOT },
  });
  expect(stores.get("a")?.getSnapshot()).toBeUndefined();
  expect(stores.get("b")?.getSnapshot()).toBeDefined();

  stores.handleMessage({
    kind: "conversation",
    conversationId: "missing",
    message: { kind: "snapshot", state: SNAPSHOT },
  });
  expect(stores.get("missing")).toBeUndefined();
});

test("each store wraps its intents in its conversation's envelope", () => {
  const sent: WebviewIntent[] = [];
  const stores = new ConversationStores((intent) => sent.push(intent));
  stores.handleMessage({ kind: "layout", layout: layoutOf("a", "b") });

  stores.get("b")?.sendIntent({ kind: "abort", path: [] });
  expect(sent).toEqual([
    { kind: "conversation", conversationId: "b", intent: { kind: "abort", path: [] } },
  ]);
});
