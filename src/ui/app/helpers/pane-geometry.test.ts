// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { Pane } from "../../../protocol/webview-messages";
import { clampRatio, closingGeometry, paneGeometry } from "./pane-geometry";

const leaf = (conversationId: string): Pane => ({ kind: "conversation", conversationId });

// A beside (B above C), the layout the epic draws.
const TREE: Pane = {
  kind: "split",
  id: "outer",
  direction: "right",
  ratio: 0.5,
  first: leaf("a"),
  second: {
    kind: "split",
    id: "inner",
    direction: "down",
    ratio: 0.25,
    first: leaf("b"),
    second: leaf("c"),
  },
};

test("divides the area by each split's direction and ratio", () => {
  const { leaves, dividers } = paneGeometry(TREE);

  expect(leaves).toEqual([
    { conversationId: "a", rect: { x: 0, y: 0, w: 0.5, h: 1 }, side: "left" },
    { conversationId: "b", rect: { x: 0.5, y: 0, w: 0.5, h: 0.25 }, side: "up" },
    { conversationId: "c", rect: { x: 0.5, y: 0.25, w: 0.5, h: 0.75 }, side: "down" },
  ]);
  expect(dividers.map(({ splitId, direction }) => [splitId, direction])).toEqual([
    ["outer", "right"],
    ["inner", "down"],
  ]);
});

test("a closed pane and its divider leave past its edge while the others take their new places", () => {
  // Close the first pane: the split beside it, with its own divider, takes the whole area.
  const inner = (TREE as Extract<Pane, { kind: "split" }>).second;
  const first = closingGeometry(TREE, inner);

  // It leaves to the left while the other panes and dividers fill the area.
  expect(first.leaves.map(({ conversationId, rect }) => [conversationId, rect])).toEqual([
    ["a", { x: -0.5, y: 0, w: 0.5, h: 1 }],
    ["b", { x: 0, y: 0, w: 1, h: 0.25 }],
    ["c", { x: 0, y: 0.25, w: 1, h: 0.75 }],
  ]);
  expect(first.dividers.map(({ splitId, ratio, rect }) => [splitId, ratio, rect.w])).toEqual([
    ["outer", 0, 1],
    ["inner", 0.25, 1],
  ]);

  // Close the bottom pane: it leaves downwards.
  const last = closingGeometry(TREE, { ...TREE, second: leaf("b") } as Pane);

  // The pane above it grows and its divider moves to the edge.
  expect(last.leaves[1]?.rect).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
  expect(last.leaves[2]?.rect).toEqual({ x: 0.5, y: 1, w: 0.5, h: 0.75 });
  expect(last.dividers.map(({ ratio }) => ratio)).toEqual([0.5, 1]);
});

test("an override replaces one split's ratio and every ratio stays within 10% to 90%", () => {
  const dragged = paneGeometry(TREE, { splitId: "outer", ratio: 0.99 });
  expect(dragged.leaves[0]?.rect.w).toBeCloseTo(0.9);
  expect(dragged.dividers[1]?.ratio).toBe(0.25);

  expect(clampRatio(0)).toBe(0.1);
  expect(clampRatio(Number.NaN)).toBe(0.5);
});
