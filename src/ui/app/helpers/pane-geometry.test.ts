// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { Pane } from "../../../protocol/webview-messages";
import { clampRatio, paneGeometry } from "./pane-geometry";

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
    { conversationId: "a", rect: { x: 0, y: 0, w: 0.5, h: 1 } },
    { conversationId: "b", rect: { x: 0.5, y: 0, w: 0.5, h: 0.25 } },
    { conversationId: "c", rect: { x: 0.5, y: 0.25, w: 0.5, h: 0.75 }, openedFrom: "down" },
  ]);
  expect(dividers.map(({ splitId, direction }) => [splitId, direction])).toEqual([
    ["outer", "right"],
    ["inner", "down"],
  ]);
});

test("an override replaces one split's ratio and every ratio stays within 10% to 90%", () => {
  const dragged = paneGeometry(TREE, { splitId: "outer", ratio: 0.99 });
  expect(dragged.leaves[0]?.rect.w).toBeCloseTo(0.9);
  expect(dragged.dividers[1]?.ratio).toBe(0.25);

  expect(clampRatio(0)).toBe(0.1);
  expect(clampRatio(Number.NaN)).toBe(0.5);
});
