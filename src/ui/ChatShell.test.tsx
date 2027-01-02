// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test } from "bun:test";
import { readySnapshot, settledSession } from "../../test/fixtures/host-state";
import { draftOf, typeDraft } from "../../test/message-input";
import type { Layout, Pane, WebviewIntent } from "../protocol/webview-messages";
import { ChatShell } from "./ChatShell";
import { ConversationStores } from "./state/conversation-stores";

const leaf = (conversationId: string): Pane => ({ kind: "conversation", conversationId });

const split = (
  first: Pane,
  second: Pane,
  options: { id?: string; direction?: "right" | "down"; ratio?: number } = {},
): Pane => ({
  kind: "split",
  id: options.id ?? "split",
  direction: options.direction ?? "right",
  ratio: options.ratio ?? 0.5,
  first,
  second,
});

/** A layout with one tab holding the given tree. */
const oneTab = (root: Pane, focusedConversationId: string): Layout => ({
  tabs: [{ id: "t", root, focusedConversationId }],
  selectedTabId: "t",
});

/** A layout with one single-pane tab per conversation. */
const tabsOf = (ids: string[], selected: string): Layout => ({
  tabs: ids.map((id) => ({
    id: `t-${id}`,
    root: leaf(id),
    focusedConversationId: id,
  })),
  selectedTabId: `t-${selected}`,
});

/** A ready snapshot named after its conversation. */
const snapshotOf = (id: string) =>
  readySnapshot({ sessionState: settledSession({ sessionId: id, sessionName: `Chat ${id}` }) });

/**
 * Hands the layout to fresh or existing stores, then gives every conversation it shows a
 * snapshot, so the views render the way they do after the host's first messages.
 */
function deliver(stores: ConversationStores, layout: Layout, ids: string[]): void {
  stores.handleMessage({ kind: "layout", layout });
  for (const id of ids) {
    stores.handleMessage({
      kind: "conversation",
      conversationId: id,
      message: { kind: "snapshot", state: snapshotOf(id) },
    });
  }
}

/** Builds stores that record the intents the views send. */
function recordingStores() {
  const intents: WebviewIntent[] = [];
  const stores = new ConversationStores((intent) => intents.push(intent));
  const focusReports = () =>
    intents.filter(
      (intent) => intent.kind === "conversation" && intent.intent.kind === "focusPane",
    );

  return { intents, stores, focusReports };
}

test("every tab stays mounted, and only the selected one is visible", () => {
  const { stores } = recordingStores();
  const layout = tabsOf(["a", "b"], "b");
  deliver(stores, layout, ["a", "b"]);

  const { container, rerender } = render(<ChatShell layout={layout} stores={stores} />);
  const areas = () => [...container.querySelectorAll<HTMLElement>(".omp-panes")];
  expect(container.querySelectorAll(".omp-app")).toHaveLength(2);
  expect(areas().map((area) => area.style.display)).toEqual(["none", ""]);

  // Selecting the other tab swaps visibility without rebuilding either view.
  const [first] = [...container.querySelectorAll(".omp-app")];
  rerender(<ChatShell layout={{ ...layout, selectedTabId: "t-a" }} stores={stores} />);
  expect(container.querySelector(".omp-app")).toBe(first!);
  expect(areas().map((area) => area.style.display)).toEqual(["", "none"]);
});

test("shows a placeholder until the host sends the layout", () => {
  render(<ChatShell layout={undefined} stores={new ConversationStores(() => {})} />);
  expect(screen.getByText("Connecting to omp…")).toBeDefined();
});

test("the tab strip appears only with two or more tabs", () => {
  const single = recordingStores();
  const alone = tabsOf(["a"], "a");
  deliver(single.stores, alone, ["a"]);
  const view = render(<ChatShell layout={alone} stores={single.stores} />);
  expect(screen.queryByRole("tablist")).toBeNull();
  view.unmount();

  const pair = recordingStores();
  const both = tabsOf(["a", "b"], "a");
  deliver(pair.stores, both, ["a", "b"]);
  render(<ChatShell layout={both} stores={pair.stores} />);
  const tabs = screen.getAllByRole("tab");
  expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false"]);
  expect(tabs[0]!.title).toBe("Chat a");
});

test("clicking a tab selects it and its close button closes it", () => {
  const { intents, stores } = recordingStores();
  const layout = tabsOf(["a", "b"], "a");
  deliver(stores, layout, ["a", "b"]);
  render(<ChatShell layout={layout} stores={stores} />);
  fireEvent.click(screen.getAllByRole("tab")[1]!);
  fireEvent.click(screen.getAllByTitle("Close tab")[0]!);
  expect(intents.filter((intent) => intent.kind !== "conversation")).toEqual([
    { kind: "selectTab", tabId: "t-b" },
    { kind: "closeTab", tabId: "t-a" },
  ]);
});

test("splitting and collapsing a tab keeps each surviving conversation mounted with its draft", async () => {
  // Arrange: one pane with a draft typed into it.
  const { intents, stores } = recordingStores();
  const alone = oneTab(leaf("a"), "a");
  deliver(stores, alone, ["a"]);
  const { container, rerender } = render(<ChatShell layout={alone} stores={stores} />);
  const inputs = () => screen.getAllByLabelText("Message");
  const apps = () => [...container.querySelectorAll<HTMLElement>(".omp-app")];
  typeDraft(inputs()[0]!, "draft a");
  const appA = apps()[0]!;

  // Act: split it and type into the new pane.
  const divided = oneTab(split(leaf("a"), leaf("b")), "b");
  deliver(stores, divided, ["b"]);
  rerender(<ChatShell layout={divided} stores={stores} />);
  typeDraft(inputs()[1]!, "draft b");

  // Assert: both panes show, and the first kept its element and draft.
  expect(apps()).toHaveLength(2);
  expect(apps()[0]).toBe(appA);
  expect(inputs().map(draftOf)).toEqual(["draft a", "draft b"]);
  const appB = apps()[1]!;

  // Act: close the first pane.
  const collapsed = oneTab(leaf("b"), "b");
  deliver(stores, collapsed, []);
  rerender(<ChatShell layout={collapsed} stores={stores} />);

  // The closed pane stays, taking no input, while it slides out to its side, whatever else the
  // host says meanwhile.
  rerender(<ChatShell layout={oneTab(leaf("b"), "b")} stores={stores} />);
  const closing = container.querySelector<HTMLElement>(".omp-pane")!;

  // The closed pane is still there, inert and heading left. It keeps its close button, whose
  // removal would skip the slide, but the last pane does not offer to close.
  const closeButtons = screen.getAllByLabelText("Close pane");
  expect(closeButtons.map((button) => button.closest(".omp-pane"))).toEqual([closing]);
  expect([apps().length, closing.dataset.slidesTo, closing.hasAttribute("inert")]).toEqual([
    2,
    "left",
    true,
  ]);

  // The survivor heads for the whole area at once, and a resize meanwhile is dropped.
  const survivor = container.querySelectorAll<HTMLElement>(".omp-pane")[1]!;
  expect([closing.style.left, survivor.style.left, survivor.style.width]).toEqual([
    "-50%",
    "0%",
    "100%",
  ]);
  fireEvent.keyDown(screen.getByRole("separator"), { key: "End" });

  // No resize reaches the host.
  expect(intents.filter((intent) => intent.kind === "resizePane")).toEqual([]);

  // Assert: once the slide ends, only the second pane is left, with its draft.
  await waitFor(() => expect(apps()).toHaveLength(1));
  expect(apps()[0]).toBe(appB);
  expect(inputs().map(draftOf)).toEqual(["draft b"]);
});

test("a reply that arrived in a hidden tab shows at once, and the next one is typed", async () => {
  // Two tabs, the first on screen, with a running turn in each.
  const { stores } = recordingStores();
  const layout = tabsOf(["a", "b"], "a");
  deliver(stores, layout, ["a", "b"]);
  const { container, rerender } = render(<ChatShell layout={layout} stores={stores} />);
  const reply = (id: string, text: string) =>
    act(() =>
      stores.handleMessage({
        kind: "conversation",
        conversationId: "a",
        message: {
          kind: "delta",
          delta: {
            kind: "entriesAppended",
            entries: [
              {
                type: "message",
                id,
                parentId: null,
                timestamp: new Date(1).toISOString(),
                message: { role: "assistant", content: [{ type: "text", text }], timestamp: 1 },
              } as never,
            ],
          },
        },
      }),
    );
  const last = () => [...container.querySelectorAll(".omp-message-body")].at(-1)?.textContent;

  // The reader leaves, a reply arrives, and the reader comes back.
  rerender(<ChatShell layout={{ ...layout, selectedTabId: "t-b" }} stores={stores} />);
  const missed = "This whole reply arrived while nobody was looking.";
  reply("missed", missed);
  rerender(<ChatShell layout={layout} stores={stores} />);

  // The missed reply is there whole.
  expect(last()).toContain(missed);

  // What arrives from now on is new, so it is typed.
  await act(() => Bun.sleep(5));
  const next = "This one arrives in front of the reader, letter by letter.";
  reply("next", next);
  expect(last()).not.toContain(next);
  await waitFor(() => expect(last()).toContain(next), { timeout: 3000 });
});

test("under reduced motion a closed pane leaves at once", () => {
  // The system asks for reduced motion.
  const { matchMedia } = window;
  window.matchMedia = ((query: string) => ({
    ...matchMedia(query),
    matches: query.includes("reduce"),
    addEventListener() {},
    removeEventListener() {},
  })) as typeof matchMedia;
  try {
    // A split tab is on screen.
    const { stores } = recordingStores();
    const divided = oneTab(split(leaf("a"), leaf("b")), "b");
    deliver(stores, divided, ["a", "b"]);
    const { container, rerender } = render(<ChatShell layout={divided} stores={stores} />);

    // One of its panes closes.
    const collapsed = oneTab(leaf("b"), "b");
    deliver(stores, collapsed, []);
    rerender(<ChatShell layout={collapsed} stores={stores} />);

    // The closed pane is gone at once.
    expect(container.querySelectorAll(".omp-pane")).toHaveLength(1);
  } finally {
    window.matchMedia = matchMedia;
  }
});

test("only a pane added to a tab on screen slides in, once, from the side it opens on", async () => {
  // A restored split shows its panes at once.
  const { stores } = recordingStores();
  const restored = oneTab(split(leaf("a"), leaf("b")), "a");
  deliver(stores, restored, ["a", "b"]);
  const { container, rerender } = render(<ChatShell layout={restored} stores={stores} />);
  const slides = () =>
    [...container.querySelectorAll<HTMLElement>(".omp-pane")].map(
      (pane) => pane.dataset.slidesFrom,
    );

  // Neither pane slides.
  expect(slides()).toEqual([undefined, undefined]);

  // Splitting the second pane slides only the new one.
  const divided = oneTab(split(leaf("a"), split(leaf("b"), leaf("c"), { id: "s2" })), "c");
  deliver(stores, divided, ["c"]);
  rerender(<ChatShell layout={divided} stores={stores} />);

  // Only the added pane slides, from the right.
  expect(slides()).toEqual([undefined, undefined, "right"]);

  // The side is forgotten once the pane arrived, so showing a hidden tab again replays nothing.
  await waitFor(() => expect(slides()[2]).toBeUndefined());
});

test("leaving a tab while its panes move ends the motion, so nothing plays on return", async () => {
  // Arrange: a split tab on screen beside a second tab.
  const { stores } = recordingStores();
  const withTabs = (root: Pane, focused: string, selectedTabId: string): Layout => ({
    tabs: [
      { id: "t", root, focusedConversationId: focused },
      { id: "u", root: leaf("c"), focusedConversationId: "c" },
    ],
    selectedTabId,
  });
  const divided = split(leaf("a"), leaf("b"));
  deliver(stores, withTabs(divided, "b", "t"), ["a", "b", "c"]);
  const { container, rerender } = render(
    <ChatShell layout={withTabs(divided, "b", "t")} stores={stores} />,
  );
  const panes = () => container.querySelectorAll(".omp-panes")[0]!.querySelectorAll(".omp-pane");
  expect(panes()).toHaveLength(2);

  // Act: a pane closes, and the reader leaves the tab before it is gone.
  const closed = leaf("b");
  rerender(<ChatShell layout={withTabs(closed, "b", "t")} stores={stores} />);
  expect(panes()).toHaveLength(2);
  rerender(<ChatShell layout={withTabs(closed, "b", "u")} stores={stores} />);

  // Assert: the closed pane goes while the tab is hidden, and the return finds nothing in motion.
  await waitFor(() => expect(panes()).toHaveLength(1), { timeout: 200 });
  rerender(<ChatShell layout={withTabs(closed, "b", "t")} stores={stores} />);
  expect(container.querySelector("[data-motion]")).toBeNull();
});

test("a tab marks only its focused pane, also when it is alone", () => {
  // A split tab with the second pane focused.
  const { stores } = recordingStores();
  const layout = oneTab(split(leaf("a"), leaf("b")), "b");
  deliver(stores, layout, ["a", "b"]);
  const marks = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLElement>(".omp-pane")].map((pane) => pane.dataset.focused);
  const view = render(<ChatShell layout={layout} stores={stores} />);

  // Only that pane is marked.
  expect(marks(view.container)).toEqual(["false", "true"]);
  view.unmount();

  // One pane keeps its mark, so the line does not appear and vanish with a split.
  const alone = oneTab(leaf("a"), "a");
  deliver(stores, alone, []);
  const single = render(<ChatShell layout={alone} stores={stores} />);

  // The lone pane is marked.
  expect(marks(single.container)).toEqual(["true"]);
});

test("a press in another pane moves focus out of the old composer and reports only once", () => {
  // Arrange: two panes, the first focused.
  const { stores, focusReports } = recordingStores();
  const tree = split(leaf("a"), leaf("b"));
  const layout = oneTab(tree, "a");
  deliver(stores, layout, ["a", "b"]);
  const { container, rerender } = render(<ChatShell layout={layout} stores={stores} />);
  const panes = () => [...container.querySelectorAll<HTMLElement>(".omp-pane")];
  const firstInput = screen.getAllByLabelText("Message")[0]!;

  // Act: press the focused pane, then the other one twice.
  fireEvent.pointerDown(panes()[0]!);
  expect(focusReports()).toEqual([]);
  fireEvent.pointerDown(panes()[1]!);
  fireEvent.pointerDown(panes()[1]!);

  // Assert: one report names the second conversation.
  expect(focusReports()).toEqual([
    { kind: "conversation", conversationId: "b", intent: { kind: "focusPane" } },
  ]);

  // The host's answer keeps the clicked pane focused rather than reviving the old composer.
  rerender(<ChatShell layout={oneTab(tree, "b")} stores={stores} />);
  expect(document.activeElement).toBe(panes()[1]!);
  expect(document.activeElement).not.toBe(firstInput);
  expect(focusReports()).toHaveLength(1);
});

test("a pressed pane stays folded until release, so the click lands where it was aimed", async () => {
  // A split tab whose unfocused pane is folded.
  const { stores } = recordingStores();
  const tree = split(leaf("a"), leaf("b"));
  const layout = oneTab(tree, "a");
  deliver(stores, layout, ["a", "b"]);
  const { container, rerender } = render(<ChatShell layout={layout} stores={stores} />);
  const second = container.querySelectorAll<HTMLElement>(".omp-pane")[1]!;

  // The unfocused pane starts folded.
  expect(second.dataset.folded).toBe("true");

  // The host focuses the pane while the pointer is still down.
  fireEvent.pointerDown(second);
  rerender(<ChatShell layout={oneTab(tree, "b")} stores={stores} />);

  // It is focused but still folded.
  expect([second.dataset.focused, second.dataset.folded]).toEqual(["true", "true"]);

  // The pointer is released.
  fireEvent.pointerUp(window);

  // The pane unfolds.
  await waitFor(() => expect(second.dataset.folded).toBe("false"));
});

test("focusing a control in an unfocused pane reports that pane once", () => {
  const { stores, focusReports } = recordingStores();
  const layout = oneTab(split(leaf("a"), leaf("b")), "a");
  deliver(stores, layout, ["a", "b"]);
  render(<ChatShell layout={layout} stores={stores} />);
  const secondInput = screen.getAllByLabelText("Message")[1]!;

  secondInput.focus();
  secondInput.blur();
  secondInput.focus();

  expect(focusReports()).toEqual([
    { kind: "conversation", conversationId: "b", intent: { kind: "focusPane" } },
  ]);
});

test("a host focus change moves keyboard focus into the newly focused pane without a report", () => {
  const { stores, focusReports } = recordingStores();
  const tree = split(leaf("a"), leaf("b"));
  const layout = oneTab(tree, "a");
  deliver(stores, layout, ["a", "b"]);
  const { rerender } = render(<ChatShell layout={layout} stores={stores} />);
  const inputs = () => screen.getAllByLabelText("Message");
  expect(document.activeElement).toBe(inputs()[0]!);

  // The host moves the tab's focus; an unrelated update afterwards leaves the control alone.
  rerender(<ChatShell layout={oneTab(tree, "b")} stores={stores} />);
  expect(document.activeElement).toBe(inputs()[1]!);
  inputs()[1]!.blur();
  rerender(<ChatShell layout={oneTab(tree, "b")} stores={stores} />);
  expect(document.activeElement).not.toBe(inputs()[1]!);
  expect(focusReports()).toEqual([]);
});

test("a divider drag shows the ratio live, clamps it, and sends only the final one", () => {
  // Arrange: two side by side panes in a 1000 by 500 area.
  const { intents, stores } = recordingStores();
  const layout = oneTab(split(leaf("a"), leaf("b"), { id: "s1" }), "a");
  deliver(stores, layout, ["a", "b"]);
  const { container } = render(<ChatShell layout={layout} stores={stores} />);
  container.querySelector<HTMLElement>(".omp-panes")!.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 1000, height: 500 }) as DOMRect;
  const divider = screen.getByRole("separator");
  const resizes = () => intents.filter((intent) => intent.kind === "resizePane");
  expect(divider.getAttribute("aria-orientation")).toBe("vertical");
  expect(divider.getAttribute("aria-valuenow")).toBe("50");

  // Act: drag to 30%, then past the limit.
  fireEvent.pointerDown(divider, { pointerId: 1, button: 0, clientX: 500 });
  fireEvent.pointerMove(divider, { pointerId: 1, clientX: 300 });
  expect(divider.getAttribute("aria-valuenow")).toBe("30");
  expect(resizes()).toEqual([]);
  fireEvent.pointerMove(divider, { pointerId: 1, clientX: 999 });
  expect(divider.getAttribute("aria-valuenow")).toBe("90");
  fireEvent.pointerUp(divider, { pointerId: 1, clientX: 999 });

  // Assert: the host receives one final ratio inside the limit.
  expect(resizes()).toEqual([{ kind: "resizePane", tabId: "t", splitId: "s1", ratio: 0.9 }]);
});

test("a cancelled drag, a zero-size area and keyboard steps resize safely", () => {
  const { intents, stores } = recordingStores();
  const layout = oneTab(split(leaf("a"), leaf("b"), { id: "s1", direction: "down" }), "a");
  deliver(stores, layout, ["a", "b"]);
  const { container } = render(<ChatShell layout={layout} stores={stores} />);
  const area = container.querySelector<HTMLElement>(".omp-panes")!;
  const divider = screen.getByRole("separator");
  const ratios = () =>
    intents.flatMap((intent) => (intent.kind === "resizePane" ? [intent.ratio] : []));
  expect(divider.getAttribute("aria-orientation")).toBe("horizontal");

  // A drag in an area without size changes and sends nothing.
  area.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 }) as DOMRect;
  fireEvent.pointerDown(divider, { pointerId: 1, button: 0 });
  fireEvent.pointerMove(divider, { pointerId: 1, clientY: 100 });
  fireEvent.pointerUp(divider, { pointerId: 1, clientY: 100 });
  expect(divider.getAttribute("aria-valuenow")).toBe("50");

  // A cancelled drag drops its live ratio and sends nothing.
  area.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500 }) as DOMRect;
  fireEvent.pointerDown(divider, { pointerId: 1, button: 0 });
  fireEvent.pointerMove(divider, { pointerId: 1, clientY: 100 });
  expect(divider.getAttribute("aria-valuenow")).toBe("20");
  fireEvent.pointerCancel(divider, { pointerId: 1 });
  expect(divider.getAttribute("aria-valuenow")).toBe("50");
  expect(ratios()).toEqual([]);

  // Arrow keys along the split's axis step it, and Home jumps to the lower limit.
  fireEvent.keyDown(divider, { key: "ArrowLeft" });
  expect(ratios()).toEqual([]);
  fireEvent.keyDown(divider, { key: "ArrowDown" });
  fireEvent.keyDown(divider, { key: "Home" });
  expect(ratios()).toHaveLength(2);
  expect(ratios()[0]).toBeCloseTo(0.55);
  expect(ratios()[1]).toBe(0.1);
});
