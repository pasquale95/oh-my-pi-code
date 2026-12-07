// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { Pane } from "../protocol/webview-messages";
import { ConversationRegistry } from "./conversation-registry";
import { SavedChat, type SavedChatRecord } from "./saved-chat";
import { TabLayout } from "./tab-layout";

/** Builds a layout over a store whose writes are collected. */
function setup(stored?: unknown) {
  const writes: SavedChatRecord[] = [];
  const saved = new SavedChat(stored, async (record) => {
    writes.push(record);
  });
  const registry = new ConversationRegistry(
    (id) =>
      ({
        id,
        runtime: { resendSnapshot: () => {} },
        workspace: { workingFolder: "/default" },
        dispose: () => {},
      }) as never,
    { info: () => {} } as never,
  );
  const layout = new TabLayout(registry, () => {}, saved);

  return { saved, layout, registry, writes };
}

const tab = (id: string, conversationId: string) => ({
  id,
  root: { kind: "conversation", conversationId },
});

const pane = (conversationId: string) => ({ kind: "conversation", conversationId });
const splitOf = (
  id: string,
  first: unknown,
  second: unknown,
  ratio: unknown = 0.5,
  direction: unknown = "right",
) => ({ kind: "split", id, direction, ratio, first, second });
const treeTab = (id: string, root: unknown, focusedConversationId?: unknown) => ({
  id,
  root,
  focusedConversationId,
});

// A split that holds itself as its second pane, as a corrupted record could.
const cyclicSplit = () => {
  const node: Record<string, unknown> = splitOf("s", pane("a"), undefined);
  node.second = node;

  return node;
};

const splitIdOf = (root: Pane) => {
  if (root.kind !== "split") {
    throw new Error("the tab is not split");
  }

  return root.id;
};

test("a saved record restores the tabs with their ids, order, selection and session files", () => {
  const first = setup();
  const a = first.layout.open();
  const b = first.layout.open();
  first.layout.open();
  first.layout.select(first.layout.layout.tabs[1]!.id);
  void first.saved.selection(a.id).update("/s/a.jsonl");
  void first.saved.selection(b.id).update("/s/b.jsonl");

  // A new window reads the last record written.
  const stored = structuredClone(first.writes.at(-1));
  const second = setup(stored);
  const restored = second.layout.restore();
  expect(restored.map(({ id }) => id)).toEqual(
    first.layout.layout.tabs.map((t) => t.focusedConversationId),
  );
  expect(second.layout.layout).toEqual(first.layout.layout);
  expect(second.registry.focused?.id).toBe(b.id);
  expect(second.saved.selection(a.id).get()).toBe("/s/a.jsonl");
  expect(second.saved.selection(b.id).get()).toBe("/s/b.jsonl");
});

test.each([
  undefined,
  null,
  "text",
  {},
  { layout: { tabs: [], selectedTabId: "t" } },
  { layout: { tabs: "text", selectedTabId: "t" } },
  { layout: { tabs: [{ id: "t" }], selectedTabId: "t" } },
  { layout: { tabs: [tab("t", "c"), tab("t", "d")], selectedTabId: "t" } },
  { layout: { tabs: [tab("t", "c"), tab("u", "c")], selectedTabId: "t" } },
])("an invalid record restores nothing: %j", (stored) => {
  const { layout } = setup(stored);
  expect(layout.restore()).toEqual([]);
  expect(layout.layout.tabs).toEqual([]);
});

test("an unknown selected tab falls back to the first", () => {
  const { layout } = setup({
    layout: { tabs: [tab("t", "c"), tab("u", "d")], selectedTabId: "x" },
  });
  layout.restore();
  expect(layout.layout.selectedTabId).toBe("t");
});

test("a session file listed twice stays with the first tab", () => {
  const { saved } = setup({
    layout: { tabs: [tab("t", "c"), tab("u", "d")], selectedTabId: "t" },
    sessionFiles: { c: "/s/a.jsonl", d: "/s/a.jsonl" },
  });
  expect(saved.selection("c").get()).toBe("/s/a.jsonl");
  expect(saved.selection("d").get()).toBeUndefined();
  expect(saved.owner("/s/a.jsonl")).toBe("c");
});

test("conversations updating together keep each other's entries, and closing a tab drops its entry", async () => {
  const { saved, layout, writes } = setup();
  const a = layout.open();
  const b = layout.open();
  await Promise.all([
    saved.selection(a.id).update("/s/a.jsonl"),
    saved.selection(b.id).update("/s/b.jsonl"),
  ]);
  expect(writes.at(-1)!.sessionFiles).toEqual({ [a.id]: "/s/a.jsonl", [b.id]: "/s/b.jsonl" });

  layout.close(layout.layout.tabs[0]!.id);
  expect(writes.at(-1)!.sessionFiles).toEqual({ [b.id]: "/s/b.jsonl" });
  expect(saved.owner("/s/a.jsonl")).toBeUndefined();
});

test("opening a session in a new tab seeds its conversation and the guard finds the owner", () => {
  const { saved, layout } = setup();
  layout.open();
  const opened = layout.open("/s/c.jsonl");
  expect(saved.selection(opened.id).get()).toBe("/s/c.jsonl");

  layout.select(layout.layout.tabs[0]!.id);
  expect(layout.showOpenSession("/s/c.jsonl")).toBe(true);
  expect(layout.layout.selectedTabId).toBe(layout.layout.tabs[1]!.id);
  expect(layout.showOpenSession("/s/none.jsonl")).toBe(false);
});

test("an earlier switch settling keeps the claim of a later queued switch to the same file", () => {
  const { saved } = setup();

  // Tab A queues switches to X, then Y, then X again.
  const releaseFirstX = saved.claim("/s/x.jsonl", "a");
  const releaseY = saved.claim("/s/y.jsonl", "a");
  const releaseLastX = saved.claim("/s/x.jsonl", "a");

  // The first two switches settle while the last one is still running.
  releaseFirstX();
  releaseY();
  expect(saved.owner("/s/x.jsonl", "b")).toBe("a");

  // Once the last switch settles, the file is free again.
  releaseLastX();
  expect(saved.owner("/s/x.jsonl", "b")).toBeUndefined();
});

test("a session file is found and claimed under any spelling of its path", () => {
  const { saved, layout } = setup();
  layout.open();
  const opened = layout.open("/s/c.jsonl");

  // An open file is held by its tab however the path is written.
  expect(saved.owner("/s/./c.jsonl")).toBe(opened.id);
  expect(saved.owner("/s/x/../c.jsonl")).toBe(opened.id);

  // A claim made under one spelling reserves the file under the others.
  saved.claim("/s/./y.jsonl", "a");
  expect(saved.owner("/s/y.jsonl", "b")).toBe("a");
});

test("a saved record restores every tab's split tree, ratios, focused pane and session files", () => {
  const first = setup();
  const a = first.layout.open();
  const b = first.layout.split(a.id, "right")!;
  const c = first.layout.split(b.id, "down")!;
  const other = first.layout.open();
  const splitTab = first.layout.layout.tabs[0]!;
  first.layout.resize(splitTab.id, splitIdOf(splitTab.root), 0.3);
  // The pane focused last in the hidden tab is the one restored when it is shown.
  first.layout.focus(a.id);
  void first.saved.selection(a.id).update("/s/a.jsonl");
  void first.saved.selection(c.id).update("/s/c.jsonl");

  // A new window reads the last record written and recreates a conversation per pane.
  const second = setup(structuredClone(first.writes.at(-1)));
  const restored = second.layout.restore();

  expect(restored.map(({ id }) => id)).toEqual([a.id, b.id, c.id, other.id]);
  expect(second.layout.layout).toEqual(first.layout.layout);
  expect(second.layout.layout.tabs[0]).toMatchObject({
    root: { kind: "split", ratio: 0.3, first: pane(a.id) },
    focusedConversationId: a.id,
  });
  expect(second.registry.focused?.id).toBe(other.id);
  expect(second.saved.selection(a.id).get()).toBe("/s/a.jsonl");
  expect(second.saved.selection(c.id).get()).toBe("/s/c.jsonl");
  expect(second.saved.selection(b.id).get()).toBeUndefined();

  // Showing the hidden tab restores its focused pane.
  second.layout.select(second.layout.layout.tabs[0]!.id);
  expect(second.registry.focused?.id).toBe(a.id);
});

test("a restored focused pane is the one a focus move or a close returns to", () => {
  // A tab shaped like (B / C) | A with C focused is saved.
  const first = setup();
  const b = first.layout.open();
  const a = first.layout.split(b.id, "right")!;
  const c = first.layout.split(b.id, "down")!;
  const record = first.writes.at(-1);

  // Moving right and back left returns to C, not to B.
  const moved = setup(structuredClone(record));
  moved.layout.restore();
  expect(moved.layout.moveFocus("right")).toBe(a.id);
  expect(moved.layout.moveFocus("left")).toBe(c.id);

  // Moving right and closing that pane also returns to C.
  const closed = setup(structuredClone(record));
  closed.layout.restore();
  closed.layout.moveFocus("right");
  closed.layout.closePane(a.id);
  expect(closed.registry.focused?.id).toBe(c.id);
});

const invalidRoots: [string, unknown][] = [
  ["a split with one child", splitOf("s", pane("a"), undefined)],
  ["a split with a null child", splitOf("s", pane("a"), null)],
  ["a node of an unknown kind", splitOf("s", pane("a"), { kind: "grid" })],
  ["a leaf without a conversation", splitOf("s", pane("a"), { kind: "conversation" })],
  ["a ratio below 0", splitOf("s", pane("a"), pane("b"), -0.1)],
  ["a ratio above 1", splitOf("s", pane("a"), pane("b"), 1.1)],
  ["a ratio that is not a number", splitOf("s", pane("a"), pane("b"), "0.5")],
  ["a ratio that is NaN", splitOf("s", pane("a"), pane("b"), Number.NaN)],
  ["an infinite ratio", splitOf("s", pane("a"), pane("b"), Infinity)],
  ["an unknown direction", splitOf("s", pane("a"), pane("b"), 0.5, "left")],
  ["a split without an id", { ...splitOf("s", pane("a"), pane("b")), id: undefined }],
  ["a conversation twice in one tree", splitOf("s", pane("a"), pane("a"))],
  ["a split twice in one tree", splitOf("s", splitOf("s", pane("a"), pane("b")), pane("c"))],
  ["a split that contains itself", cyclicSplit()],
  ["a tab without a pane tree", undefined],
];

// Each row is the tabs of a record that also holds one valid tab.
const invalidTabs: [string, unknown[]][] = [
  ...invalidRoots.map(([name, root]): [string, unknown[]] => [name, [treeTab("t", root)]]),
  [
    "a conversation in two tabs",
    [
      treeTab("t", splitOf("s", pane("a"), pane("b"))),
      treeTab("u", splitOf("s2", pane("c"), pane("b"))),
    ],
  ],
  [
    "a split in two tabs",
    [
      treeTab("t", splitOf("s", pane("a"), pane("b"))),
      treeTab("u", splitOf("s", pane("c"), pane("d"))),
    ],
  ],
];

test.each(invalidTabs)(
  "a record with %s is ignored whole, with its valid tabs and session files",
  (_name, tabs) => {
    const { layout, saved } = setup({
      layout: { tabs: [tab("ok", "x"), ...tabs], selectedTabId: "ok" },
      sessionFiles: { x: "/s/x.jsonl" },
    });

    expect(saved.restored).toBeUndefined();
    expect(layout.restore()).toEqual([]);
    expect(saved.selection("x").get()).toBeUndefined();
  },
);

test("a focused pane that no longer exists falls back to the first pane of its tab", () => {
  const { layout, registry } = setup({
    layout: {
      tabs: [
        treeTab("t", splitOf("s", pane("a"), pane("b")), "gone"),
        treeTab("u", splitOf("s2", pane("c"), pane("d")), "d"),
        treeTab("v", splitOf("s3", pane("e"), pane("f")), 42),
        // A record from before panes could split holds a leaf and no focused pane.
        tab("w", "g"),
      ],
      selectedTabId: "u",
    },
  });

  layout.restore();

  expect(layout.layout.tabs.map((t) => t.focusedConversationId)).toEqual(["a", "d", "e", "g"]);
  expect(registry.focused?.id).toBe("d");
});

test("a session file listed by two panes stays with the first", () => {
  const { saved } = setup({
    layout: { tabs: [treeTab("t", splitOf("s", pane("a"), pane("b")))], selectedTabId: "t" },
    sessionFiles: { a: "/s/a.jsonl", b: "/s/a.jsonl" },
  });

  expect(saved.selection("a").get()).toBe("/s/a.jsonl");
  expect(saved.selection("b").get()).toBeUndefined();
});

test("closing a pane drops its session file entry", async () => {
  const { saved, layout, writes } = setup();
  const a = layout.open();
  const b = layout.split(a.id, "right")!;
  await Promise.all([
    saved.selection(a.id).update("/s/a.jsonl"),
    saved.selection(b.id).update("/s/b.jsonl"),
  ]);
  expect(writes.at(-1)!.sessionFiles).toEqual({ [a.id]: "/s/a.jsonl", [b.id]: "/s/b.jsonl" });

  layout.closePane(b.id);

  expect(writes.at(-1)!.sessionFiles).toEqual({ [a.id]: "/s/a.jsonl" });
  expect(saved.owner("/s/b.jsonl")).toBeUndefined();
});

test("opening a session that another pane of the current tab holds focuses that pane", () => {
  const { saved, layout, registry } = setup();
  const a = layout.open();
  const b = layout.split(a.id, "right")!;
  void saved.selection(b.id).update("/s/b.jsonl");
  layout.focus(a.id);

  // A pane that holds the file itself is not sent away from it.
  expect(layout.showOpenSession("/s/b.jsonl", b.id)).toBe(false);
  expect(registry.focused?.id).toBe(a.id);

  // Another pane of the same tab is shown instead of opening the file twice.
  expect(layout.showOpenSession("/s/b.jsonl", a.id)).toBe(true);
  expect(layout.layout.tabs).toHaveLength(1);
  expect(layout.layout.tabs[0]!.focusedConversationId).toBe(b.id);
  expect(registry.focused?.id).toBe(b.id);
});
