// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { paneConversationIds } from "../protocol/pane-tree";
import type { Pane } from "../protocol/webview-messages";
import { closeTarget, neighbour, removeLeaf, resizeSplit, splitLeaf } from "./pane-tree";

const leaf = (conversationId: string): Pane => ({ kind: "conversation", conversationId });
const split = (
  id: string,
  direction: "right" | "down",
  first: Pane,
  second: Pane,
  ratio = 0.5,
): Pane => ({ kind: "split", id, direction, ratio, first, second });

// A | (B / (C | D))
const tree = split(
  "s1",
  "right",
  leaf("A"),
  split("s2", "down", leaf("B"), split("s3", "right", leaf("C"), leaf("D"))),
);
const none = new Map<string, number>();

test("lists the leaves from the first pane to the second", () => {
  expect(paneConversationIds(tree)).toEqual(["A", "B", "C", "D"]);
});

test.each([
  ["A", "right", "B"],
  ["C", "left", "A"],
  ["D", "left", "C"],
  ["C", "up", "B"],
  ["B", "down", "C"],
  ["C", "right", "D"],
  ["A", "left", undefined],
  ["A", "up", undefined],
  ["D", "right", undefined],
  ["D", "down", undefined],
  ["B", "up", undefined],
  ["B", "right", undefined],
] as const)("with no history %s moves %s to %p", (from, move, expected) => {
  expect(neighbour(tree, from, move, none)).toBe(expected);
});

test("a move enters a pane at the edge it comes from", () => {
  const row = split("r", "right", split("l", "right", leaf("X"), leaf("Y")), leaf("Z"));

  expect(neighbour(row, "Z", "left", none)).toBe("Y");
  expect(neighbour(row, "X", "right", none)).toBe("Y");
  expect(neighbour(row, "Y", "right", none)).toBe("Z");
});

test("a move enters the pane focused last in a subtree", () => {
  const recency = new Map([
    ["C", 1],
    ["D", 2],
  ]);

  expect(neighbour(tree, "B", "down", recency)).toBe("D");
  expect(neighbour(tree, "A", "right", recency)).toBe("D");
});

test("an unknown pane or direction goes nowhere", () => {
  expect(neighbour(tree, "missing", "left", none)).toBeUndefined();
  expect(neighbour(tree, "A", "diagonal" as never, none)).toBeUndefined();
});

test.each([
  ["A", "B"],
  ["B", "C"],
  ["C", "D"],
  ["D", "C"],
] as const)(
  "closing %s hands the focus to %s when nothing was focused before",
  (closed, target) => {
    expect(closeTarget(tree, closed, none)).toBe(target);
  },
);

test("closing hands the focus to the sibling pane focused last", () => {
  const recency = new Map([
    ["C", 1],
    ["D", 2],
  ]);

  expect(closeTarget(tree, "B", recency)).toBe("D");
  expect(closeTarget(tree, "A", recency)).toBe("D");
});

test("a lone leaf has no sibling to take the focus", () => {
  expect(closeTarget(leaf("A"), "A", none)).toBeUndefined();
  expect(closeTarget(tree, "missing", none)).toBeUndefined();
});

test("splitting a leaf nests a split holding the old pane first at an even ratio", () => {
  const result = splitLeaf(tree, "D", "down", "s4", "E");

  expect(paneConversationIds(result)).toEqual(["A", "B", "C", "D", "E"]);
  expect(result).toEqual(
    split(
      "s1",
      "right",
      leaf("A"),
      split(
        "s2",
        "down",
        leaf("B"),
        split("s3", "right", leaf("C"), split("s4", "down", leaf("D"), leaf("E"))),
      ),
    ),
  );
});

test("removing a leaf replaces its parent split with the sibling", () => {
  const result = removeLeaf(tree, "B")!;

  expect(result).toEqual(
    split("s1", "right", leaf("A"), split("s3", "right", leaf("C"), leaf("D"))),
  );
  expect(removeLeaf(leaf("A"), "A")).toBeUndefined();
  expect(removeLeaf(tree, "missing")).toBe(tree);
});

test("resizing changes one split and keeps every other pane as it was", () => {
  const result = resizeSplit(tree, "s3", 0.25);

  expect(result).toEqual(
    split(
      "s1",
      "right",
      leaf("A"),
      split("s2", "down", leaf("B"), split("s3", "right", leaf("C"), leaf("D"), 0.25)),
    ),
  );
  expect(result.kind === "split" && result.first).toBe(tree.kind === "split" && tree.first);
  expect(resizeSplit(tree, "missing", 0.25)).toBe(tree);
  expect(resizeSplit(tree, "s1", 0.5)).toBe(tree);
});
