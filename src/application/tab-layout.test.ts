// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { paneConversationIds } from "../protocol/pane-tree";
import type { Layout, Pane } from "../protocol/webview-messages";
import { ConversationRegistry } from "./conversation-registry";
import { SavedChat } from "./saved-chat";
import { TabLayout } from "./tab-layout";

function setup() {
  const posted: Layout[] = [];
  const snapshots: string[] = [];
  const disposed: string[] = [];
  const registry = new ConversationRegistry(
    (id, folder) =>
      ({
        id,
        runtime: { resendSnapshot: () => snapshots.push(id) },
        workspace: {
          workingFolder: folder?.path ?? "/default",
          isWorkingFolderLocal: folder?.isLocal ?? true,
        },
        dispose: () => disposed.push(id),
      }) as never,
    { info: () => {} } as never,
  );
  const layout = new TabLayout(
    registry,
    (value) => posted.push(value),
    new SavedChat(undefined, async () => {}),
  );
  const conversationOf = (tabId: string) =>
    layout.layout.tabs.find((tab) => tab.id === tabId)!.focusedConversationId;
  const leaf = (conversationId: string): Pane => ({ kind: "conversation", conversationId });
  const tabAt = (index: number) => layout.layout.tabs[index]!;
  // The id of the split that divides the first two panes of a tab's tree.
  const rootSplitId = (index: number) => {
    const { root } = tabAt(index);
    if (root.kind !== "split") {
      throw new Error("the tab is not split");
    }

    return root.id;
  };

  return {
    layout,
    registry,
    posted,
    snapshots,
    disposed,
    conversationOf,
    leaf,
    tabAt,
    rootSplitId,
  };
}

// Builds one tab shaped like A | (B / C) with C focused, the way a user would split it.
function threePanes() {
  const state = setup();
  const a = state.layout.open();
  const b = state.layout.split(a.id, "right")!;
  const c = state.layout.split(b.id, "down")!;

  return { ...state, a, b, c };
}

test("a new tab goes last, is selected and focuses its conversation", () => {
  const { layout, registry, posted, snapshots } = setup();
  const first = layout.open();
  const second = layout.open();

  expect(layout.layout.tabs.map((tab) => tab.focusedConversationId)).toEqual([first.id, second.id]);
  expect(layout.layout.selectedTabId).toBe(layout.layout.tabs[1]!.id);
  expect(registry.focused?.id).toBe(second.id);
  // Each change is posted, with the new conversation's state after it.
  expect(posted).toHaveLength(2);
  expect(snapshots).toEqual([first.id, second.id]);
});

test("selecting a tab moves focus with it and ignores unknown tabs", () => {
  const { layout, registry, posted } = setup();
  const first = layout.open();
  layout.open();

  layout.select(layout.layout.tabs[0]!.id);
  expect(registry.focused?.id).toBe(first.id);
  const count = posted.length;
  layout.select("missing");
  layout.select(layout.layout.tabs[0]!.id);
  expect(posted).toHaveLength(count);
});

test("closing the selected tab selects its right neighbour, else its left", () => {
  const { layout, registry, conversationOf } = setup();
  layout.open();
  layout.open();
  layout.open();
  const [a, b, c] = layout.layout.tabs.map((tab) => tab.id) as [string, string, string];

  layout.select(b);
  layout.close(b);
  expect(layout.layout.selectedTabId).toBe(c);
  expect(registry.focused?.id).toBe(conversationOf(c));

  layout.close(c);
  expect(layout.layout.selectedTabId).toBe(a);
  expect(registry.focused?.id).toBe(conversationOf(a));
});

test("closing an unselected tab keeps the selection and disposes its conversation", () => {
  const { layout, registry } = setup();
  const first = layout.open();
  layout.open();
  const selected = layout.layout.selectedTabId;

  layout.close(layout.layout.tabs[0]!.id);
  expect(layout.layout.selectedTabId).toBe(selected);
  expect(registry.get(first.id)).toBeUndefined();
});

test("closing the last tab opens a fresh one and returns its conversation", () => {
  const { layout, registry } = setup();
  const only = layout.open();

  const replacement = layout.close(layout.layout.tabs[0]!.id);
  expect(replacement).toBeDefined();
  expect(replacement?.id).not.toBe(only.id);
  expect(layout.layout.tabs).toHaveLength(1);
  expect(registry.focused?.id).toBe(replacement?.id);
  expect(layout.close("missing")).toBeUndefined();
});

test("showing a conversation selects its tab", () => {
  const { layout, registry } = setup();
  const first = layout.open();
  layout.open();

  layout.show(first.id);
  expect(registry.focused?.id).toBe(first.id);
});

test("publishing sends the layout and then every conversation's state", () => {
  const { layout, posted, snapshots } = setup();
  const first = layout.open();
  const second = layout.open();
  posted.length = 0;
  snapshots.length = 0;

  layout.publishAll();
  expect(posted).toHaveLength(1);
  expect(snapshots).toEqual([first.id, second.id]);
});

test("splitting a pane opens a fresh conversation in the folder of the pane it splits and focuses it", () => {
  const { layout, registry, posted, snapshots, leaf, tabAt } = setup();
  const source = layout.open();
  Object.assign(source.workspace, { workingFolder: "/work/a", isWorkingFolderLocal: false });
  const count = posted.length;

  const added = layout.split(source.id, "right")!;

  // The folder is known when the conversation is built, before the caller starts it.
  expect(added.id).not.toBe(source.id);
  expect(added.workspace.workingFolder).toBe("/work/a");
  // A pane split from a virtual folder stays virtual.
  expect(added.workspace.isWorkingFolderLocal).toBe(false);
  expect(tabAt(0).root).toEqual({
    kind: "split",
    id: expect.any(String),
    direction: "right",
    ratio: 0.5,
    first: leaf(source.id),
    second: leaf(added.id),
  });
  expect(layout.layout.tabs).toHaveLength(1);
  expect(tabAt(0).focusedConversationId).toBe(added.id);
  expect(registry.focused?.id).toBe(added.id);
  // One post, with the new conversation's state after it.
  expect(posted).toHaveLength(count + 1);
  expect(snapshots.at(-1)).toBe(added.id);
});

test("splitting ignores an unknown conversation and an invalid direction", () => {
  const { layout, posted, tabAt } = setup();
  const only = layout.open();
  const count = posted.length;
  const before = tabAt(0);

  expect(layout.split("missing", "right")).toBeUndefined();
  expect(layout.split(only.id, "sideways" as never)).toBeUndefined();
  expect(tabAt(0)).toBe(before);
  expect(posted).toHaveLength(count);
});

test("a pane can be split again without limit, and splitting one pane twice nests the new panes", () => {
  const { layout, registry, a, b, c, tabAt } = threePanes();

  // Splitting the first pane again puts the new pane beside it, inside its own split.
  const d = layout.split(a.id, "right")!;
  const e = layout.split(d.id, "down")!;

  expect(paneConversationIds(tabAt(0).root)).toEqual([a.id, d.id, e.id, b.id, c.id]);
  expect(registry.focused?.id).toBe(e.id);
});

test("moving focus follows the tree and returns to the pane focused last in a subtree", () => {
  const { layout, registry, posted, a, b, c } = threePanes();
  const focused = () => registry.focused?.id;

  // Inside the right subtree, up and down switch between its two panes.
  expect(layout.moveFocus("up")).toBe(b.id);
  expect(layout.moveFocus("down")).toBe(c.id);

  // Left leaves the subtree; right comes back to the pane used last, not the nearest.
  expect(layout.moveFocus("left")).toBe(a.id);
  expect(focused()).toBe(a.id);
  expect(layout.moveFocus("right")).toBe(c.id);
  expect(focused()).toBe(c.id);

  // At an edge nothing moves and nothing is posted.
  const count = posted.length;
  expect(layout.moveFocus("down")).toBeUndefined();
  expect(layout.moveFocus("right")).toBeUndefined();
  expect(layout.moveFocus("diagonal" as never)).toBeUndefined();
  expect(focused()).toBe(c.id);
  expect(posted).toHaveLength(count);
});

test("moving focus with no tab does nothing", () => {
  const { layout, posted } = setup();

  expect(layout.moveFocus("left")).toBeUndefined();
  expect(posted).toEqual([]);
});

test("closing the focused pane focuses the sibling pane used last and collapses the split", () => {
  const { layout, registry, disposed, a, b, c, leaf, tabAt } = threePanes();

  // Closing the focused C leaves A | B with B focused.
  layout.closePane(c.id);
  expect(disposed).toEqual([c.id]);
  expect(tabAt(0).root).toMatchObject({ kind: "split", first: leaf(a.id), second: leaf(b.id) });
  expect(tabAt(0).focusedConversationId).toBe(b.id);
  expect(registry.focused?.id).toBe(b.id);
  expect(registry.get(c.id)).toBeUndefined();

  // Closing the focused A leaves the lone B, which is the whole tab again.
  layout.moveFocus("left");
  layout.closePane(a.id);
  expect(tabAt(0).root).toEqual(leaf(b.id));
  expect(registry.focused?.id).toBe(b.id);
});

test("closing the focused pane prefers the pane used last in a split sibling", () => {
  const { layout, registry, a, c } = threePanes();

  // C was focused after B, so it wins over B, which is nearer to the closed pane.
  layout.moveFocus("left");
  layout.closePane(a.id);

  expect(registry.focused?.id).toBe(c.id);
});

test("closing an unfocused pane keeps the focus", () => {
  const { layout, registry, disposed, a, b, c, leaf, tabAt } = threePanes();

  layout.closePane(b.id);

  expect(disposed).toEqual([b.id]);
  expect(tabAt(0).root).toMatchObject({ kind: "split", first: leaf(a.id), second: leaf(c.id) });
  expect(tabAt(0).focusedConversationId).toBe(c.id);
  expect(registry.focused?.id).toBe(c.id);
});

test("closing the only pane of a tab closes the tab, and a replacement opens only for the last tab", () => {
  const { layout, registry, disposed, conversationOf } = setup();
  const first = layout.open();
  const second = layout.open();

  // With another tab left, the tab goes and selection moves.
  expect(layout.closePane(second.id)).toBeUndefined();
  expect(disposed).toEqual([second.id]);
  expect(layout.layout.tabs).toHaveLength(1);
  expect(registry.focused?.id).toBe(first.id);

  // The last tab is replaced by a fresh one for the caller to start.
  const replacement = layout.closePane(first.id);
  expect(replacement).toBeDefined();
  expect(layout.layout.tabs).toHaveLength(1);
  expect(conversationOf(layout.layout.selectedTabId)).toBe(replacement!.id);
  expect(layout.closePane("missing")).toBeUndefined();
});

test("closing a tab disposes the conversation of every pane in it", () => {
  const { layout, registry, disposed, a, b, c } = threePanes();
  layout.open();

  layout.close(layout.layout.tabs[0]!.id);

  expect([...disposed].sort()).toEqual([a.id, b.id, c.id].sort());
  expect(registry.all()).toHaveLength(1);
});

test("showing a pane focuses it in the current tab and in a hidden one", () => {
  const { layout, registry, posted, a, b } = threePanes();
  const other = layout.open();

  // A pane of a hidden tab brings its tab on screen with that pane focused.
  layout.show(a.id);
  expect(layout.layout.selectedTabId).toBe(layout.layout.tabs[0]!.id);
  expect(registry.focused?.id).toBe(a.id);

  // A pane of the shown tab only changes the focus.
  const count = posted.length;
  layout.show(b.id);
  expect(layout.layout.selectedTabId).toBe(layout.layout.tabs[0]!.id);
  expect(registry.focused?.id).toBe(b.id);
  expect(posted).toHaveLength(count + 1);

  // Showing what is already shown and focused changes nothing.
  layout.show(b.id);
  expect(posted).toHaveLength(count + 1);
  layout.show(other.id);
  expect(registry.focused?.id).toBe(other.id);
});

test("each tab remembers its own focused pane", () => {
  const { layout, registry, a } = threePanes();
  const other = layout.open();
  layout.focus(a.id);

  // Switching back restores the pane last focused there, not the tab's first or last.
  layout.select(layout.layout.tabs[0]!.id);
  expect(registry.focused?.id).toBe(a.id);
  layout.select(layout.layout.tabs[1]!.id);
  expect(registry.focused?.id).toBe(other.id);
  layout.select(layout.layout.tabs[0]!.id);
  expect(registry.focused?.id).toBe(a.id);
  expect(layout.layout.tabs[0]!.focusedConversationId).toBe(a.id);
});

test("a focus report updates its tab and never switches tabs", () => {
  const { layout, registry, posted, a, c } = threePanes();
  const other = layout.open();

  // The shown tab is another one, so the registry keeps following that tab.
  layout.focus(a.id);
  expect(layout.layout.tabs[0]!.focusedConversationId).toBe(a.id);
  expect(layout.layout.selectedTabId).toBe(layout.layout.tabs[1]!.id);
  expect(registry.focused?.id).toBe(other.id);

  // Unknown panes and the pane that already has the focus change nothing.
  layout.select(layout.layout.tabs[0]!.id);
  const count = posted.length;
  layout.focus(a.id);
  layout.focus("missing");
  expect(posted).toHaveLength(count);
  layout.focus(c.id);
  expect(registry.focused?.id).toBe(c.id);
});

test("resizing sets the ratio of a split in the given tab", () => {
  const { layout, posted, rootSplitId, tabAt } = threePanes();
  const splitId = rootSplitId(0);
  const count = posted.length;

  layout.resize(tabAt(0).id, splitId, 0.3);

  expect(tabAt(0).root).toMatchObject({ kind: "split", id: splitId, ratio: 0.3 });
  expect(posted).toHaveLength(count + 1);
  // The same ratio again changes nothing.
  layout.resize(tabAt(0).id, splitId, 0.3);
  expect(posted).toHaveLength(count + 1);
});

test.each([Number.NaN, Number.POSITIVE_INFINITY, 0.05, 0.95, 0, 1, -0.5, "0.5", undefined, null])(
  "resizing refuses the ratio %p",
  (ratio) => {
    const { layout, posted, rootSplitId, tabAt } = threePanes();
    const before = tabAt(0);
    const count = posted.length;

    layout.resize(tabAt(0).id, rootSplitId(0), ratio as never);

    expect(tabAt(0)).toBe(before);
    expect(posted).toHaveLength(count);
  },
);

test("resizing leaves splits of other tabs and unknown splits alone", () => {
  const { layout, posted, rootSplitId, tabAt } = threePanes();
  const splitId = rootSplitId(0);
  layout.open();
  const before = tabAt(0);
  const count = posted.length;

  // The split belongs to another tab than the one named.
  layout.resize(tabAt(1).id, splitId, 0.3);
  layout.resize(tabAt(0).id, "missing", 0.3);
  layout.resize("missing", splitId, 0.3);

  expect(tabAt(0)).toBe(before);
  expect(posted).toHaveLength(count);
});
