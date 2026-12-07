// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { readySnapshot } from "../../../../test/fixtures/host-state";
import type {
  ConversationIntent,
  SessionTree,
  SessionTreeNode,
} from "../../../protocol/webview-messages";
import { HostStore } from "../../state/store";
import { SessionTreePopover } from "./SessionTreePopover";

// happy-dom globals are registered via the preloader (see Composer.test.tsx).

function node(
  id: string,
  parentId: string | null,
  onActivePath: boolean,
  tip = id,
): SessionTreeNode {
  return { id, parentId, text: `message ${id}`, onActivePath, tip };
}

// A -> B -> C on the active path, with an off-path branch D -> E under B.
const TREE: SessionTree = {
  sessionId: "s1",
  nodes: [
    node("A", null, true),
    node("B", "A", true),
    node("D", "B", false, "tipD"),
    { ...node("E", "D", false), text: "needle" },
    node("C", "B", true),
  ],
};

function setup(
  mode: "branch" | "tree",
  request: () => Promise<SessionTree> = async () => TREE,
  connectionState: "ready" | "changing-session" = "ready",
) {
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({ kind: "snapshot", state: readySnapshot({ connectionState }) });
  store.requestSessionTree = request;
  let closed = 0;
  render(
    <SessionTreePopover
      store={store}
      mode={mode}
      sessionId="s1"
      onClose={() => {
        closed += 1;
      }}
    />,
  );

  return { intents, closed: () => closed };
}

const texts = () => screen.queryAllByRole("option").map((option) => option.textContent ?? "");

describe("SessionTreePopover", () => {
  test("shows a loading row, then the rows", async () => {
    // Hold the tree request open.
    const pending = Promise.withResolvers<SessionTree>();
    setup("tree", () => pending.promise);
    expect(screen.getByRole("status").textContent).toBe("Loading the session tree…");

    // Answer the request.
    await act(async () => pending.resolve(TREE));

    // The active path and the folded branch replace the loading row.
    expect(texts()).toHaveLength(4);
  });

  test("a failed load shows the error and no rows", async () => {
    // Fail the tree request.
    setup("tree", async () => {
      throw new Error("nope");
    });

    // Let the failure settle.
    await act(async () => {});

    // The picker says so and lists nothing.
    expect(screen.getByText("Couldn’t load the session tree.")).toBeTruthy();
    expect(texts()).toEqual([]);
  });

  test("Enter on an active row navigates to it and closes", async () => {
    // Open the tree with the first row selected.
    const view = setup("tree");
    await act(async () => {});

    // Pick it.
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });

    // The move goes to the message itself and the picker closes.
    expect(view.intents).toEqual([{ kind: "navigateTree", sessionId: "s1", entryId: "A" }]);
    expect(view.closed()).toBe(1);
  });

  test("Enter on a folded row navigates to the end of its branch", async () => {
    // Open the tree and select the folded branch.
    const view = setup("tree");
    await act(async () => {});
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });

    // Pick it.
    fireEvent.keyDown(input, { key: "Enter" });

    // The move goes to the branch's tip.
    expect(view.intents).toEqual([{ kind: "navigateTree", sessionId: "s1", entryId: "tipD" }]);
  });

  test("a branch that ends on an answered question cannot be picked", async () => {
    // Open a tree whose branch has no tip, and select that branch.
    const tree: SessionTree = {
      ...TREE,
      nodes: TREE.nodes.map((entry) => (entry.id === "D" ? { ...entry, tip: undefined } : entry)),
    };
    const view = setup("tree", async () => tree);
    await act(async () => {});
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });

    // Try to pick it.
    fireEvent.keyDown(input, { key: "Enter" });

    // Nothing is sent, the picker stays open, and the row says why it is unavailable.
    const row = screen.getAllByRole("option")[2];
    expect(view.intents).toEqual([]);
    expect(view.closed()).toBe(0);
    expect(row?.getAttribute("aria-disabled")).toBe("true");
    expect(row?.getAttribute("title")).toMatch(/answered question/);
  });

  test("Right unfolds a branch and Left folds it", async () => {
    // Open the tree and select the folded branch.
    setup("tree");
    await act(async () => {});
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[2]?.getAttribute("aria-expanded")).toBe("false");

    // Unfold it.
    fireEvent.keyDown(input, { key: "ArrowRight" });

    // Its second message appears below it.
    expect(texts()).toHaveLength(5);
    expect(screen.getAllByRole("option")[2]?.getAttribute("aria-expanded")).toBe("true");

    // Fold it again.
    fireEvent.keyDown(input, { key: "ArrowLeft" });

    // The branch is one row again.
    expect(texts()).toHaveLength(4);
  });

  test("typing filters every node across branches", async () => {
    // Open the tree with the matching message hidden in a folded branch.
    setup("tree");
    await act(async () => {});

    // Search for it.
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "needle" } });

    // It is the only row.
    expect(texts()).toEqual(["needle"]);
  });

  test("branch mode lists the active path newest first without folded rows", async () => {
    // Open the branch picker.
    setup("branch");

    // Let the tree load.
    await act(async () => {});

    // Only the active path is listed, newest first, with nothing to unfold.
    expect(texts().map((text) => text.replace(/you are here/, ""))).toEqual([
      "message C",
      "message B",
      "message A",
    ]);
    expect(screen.getAllByRole("option").some((o) => o.hasAttribute("aria-expanded"))).toBe(false);
  });

  test("marks the last active row as the current position", async () => {
    // Open the tree.
    setup("tree");

    // Let the tree load.
    await act(async () => {});

    // The newest active message carries the marker.
    expect(screen.getByText("you are here").parentElement?.textContent).toContain("message C");
  });

  test("Escape closes the picker", async () => {
    // Open the tree.
    const view = setup("tree");
    await act(async () => {});

    // Dismiss it.
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    // The picker closes.
    expect(view.closed()).toBe(1);
  });

  test("a connection that is not ready sends nothing", async () => {
    // Open the tree while the session is changing.
    const view = setup("tree", async () => TREE, "changing-session");
    await act(async () => {});

    // Try to pick the first row.
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });

    // Nothing is sent and the picker stays open.
    expect(view.intents).toEqual([]);
    expect(view.closed()).toBe(0);
  });
});
