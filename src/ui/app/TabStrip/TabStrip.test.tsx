// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, render, screen } from "@testing-library/react";
import { expect, test } from "bun:test";
import { readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { Layout } from "../../../protocol/webview-messages";
import { ConversationStores } from "../../state/conversation-stores";
import { TabStrip } from "./TabStrip";

const snapshotOf = (id: string, overrides: Partial<HostSnapshot> = {}) =>
  readySnapshot({
    sessionState: settledSession({ sessionId: id, sessionName: `Chat ${id}` }),
    ...overrides,
  });

// Tab one splits A beside B with B focused; tab two holds C alone.
const LAYOUT: Layout = {
  tabs: [
    {
      id: "one",
      root: {
        kind: "split",
        id: "s",
        direction: "right",
        ratio: 0.5,
        first: { kind: "conversation", conversationId: "a" },
        second: { kind: "conversation", conversationId: "b" },
      },
      focusedConversationId: "b",
    },
    { id: "two", root: { kind: "conversation", conversationId: "c" }, focusedConversationId: "c" },
  ],
  selectedTabId: "two",
};

function setup() {
  const stores = new ConversationStores(() => {});
  stores.handleMessage({ kind: "layout", layout: LAYOUT });
  const send = (id: string, overrides: Partial<HostSnapshot> = {}) =>
    act(() =>
      stores.handleMessage({
        kind: "conversation",
        conversationId: id,
        message: { kind: "snapshot", state: snapshotOf(id, overrides) },
      }),
    );
  for (const id of ["a", "b", "c"]) {
    send(id);
  }
  render(<TabStrip layout={LAYOUT} stores={stores} />);

  return { send, firstTab: () => screen.getAllByRole("tab")[0]! };
}

test("a tab shows its focused pane's title and lists every pane's title in the tooltip", () => {
  const { firstTab } = setup();

  expect(firstTab().textContent).toContain("Chat b");
  expect(firstTab().title).toBe("Chat a\nChat b");
});

test("a tab's dot shows the most urgent state of all its panes, whichever pane is unfocused", () => {
  const { send, firstTab } = setup();
  const dot = () => firstTab().querySelector<HTMLElement>(".omp-tab-dot")!.dataset.status;
  expect(dot()).toBe("idle");

  // A turn in the unfocused pane makes the tab running.
  send("a", { isStreaming: true });
  expect(dot()).toBe("running");

  // An unusable connection outranks a running pane.
  send("b", { connectionError: "gone" });
  expect(dot()).toBe("error");

  // A request waiting in the unfocused pane outranks both.
  send("a", { isStreaming: true, pendingApprovals: [{} as never] });
  expect(dot()).toBe("needs-you");

  // Once the request is answered, the next most urgent state shows again.
  send("a");
  expect(dot()).toBe("error");
});

test("the selected tab scrolls back into view when the strip changes width", () => {
  // Capture what the strip observes, its resize callback and every tab scrolled into view.
  const original = {
    observer: globalThis.ResizeObserver,
    scroll: Element.prototype.scrollIntoView,
  };
  let resized = () => {};
  const observed: Element[] = [];
  globalThis.ResizeObserver = class {
    constructor(callback: () => void) {
      resized = callback;
    }
    observe(target: Element) {
      observed.push(target);
    }
    unobserve() {}
    disconnect() {}
  } as never;
  const scrolled: Element[] = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };

  try {
    // The strip itself is observed, since tabs at their minimum width do not resize.
    setup();
    expect(observed).toEqual([screen.getByRole("tablist")]);

    // Resizing the strip scrolls only the selected tab, without a selection change.
    scrolled.length = 0;
    act(() => resized());
    expect(scrolled).toEqual([screen.getAllByRole("tab")[1]!.parentElement!]);
  } finally {
    globalThis.ResizeObserver = original.observer;
    Element.prototype.scrollIntoView = original.scroll;
  }
});
