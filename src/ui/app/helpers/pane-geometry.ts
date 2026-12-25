// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { EVEN_PANE_RATIO, MAX_PANE_RATIO, MIN_PANE_RATIO } from "../../../protocol/pane-tree";
import type { Pane } from "../../../protocol/webview-messages";

/** A rectangle as fractions of the tab's pane area. */
export interface PaneRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Where one conversation sits in the tab's pane area. */
interface LeafGeometry {
  readonly conversationId: string;
  readonly rect: PaneRect;
  // The split this leaf was opened from, which is the side a new pane slides in from.
  readonly openedFrom?: DividerGeometry["direction"];
}

/** The line between the two sides of one split. */
export interface DividerGeometry {
  readonly splitId: string;
  readonly direction: "right" | "down";
  // The whole split, which the divider spans and which its ratio divides.
  readonly rect: PaneRect;
  readonly ratio: number;
}

/**
 * Keeps a split ratio inside the draggable range.
 *
 * @param ratio the share of the first pane
 * @returns the ratio between the minimum and the maximum; a non-number gives an even split
 */
export function clampRatio(ratio: number): number {
  return Number.isFinite(ratio)
    ? Math.min(MAX_PANE_RATIO, Math.max(MIN_PANE_RATIO, ratio))
    : EVEN_PANE_RATIO;
}

/**
 * Computes every leaf rectangle and divider of a pane tree. Leaves come in tree order,
 * which only splitting and closing change for the survivors, so a view keyed by it
 * is never reordered.
 *
 * @param pane the root of the tree
 * @param resize a split whose ratio the view overrides while a resize is in progress
 * @returns the leaves and the dividers
 */
export function paneGeometry(
  pane: Pane,
  resize?: { splitId: string; ratio: number },
): { leaves: LeafGeometry[]; dividers: DividerGeometry[] } {
  const leaves: LeafGeometry[] = [];
  const dividers: DividerGeometry[] = [];

  // Visit a node with its rectangle; a split divides it between its two children.
  const visit = (node: Pane, rect: PaneRect, openedFrom?: DividerGeometry["direction"]): void => {
    if (node.kind === "conversation") {
      leaves.push({ conversationId: node.conversationId, rect, openedFrom });

      return;
    }
    const ratio = clampRatio(node.id === resize?.splitId ? resize.ratio : node.ratio);
    dividers.push({ splitId: node.id, direction: node.direction, rect, ratio });
    if (node.direction === "right") {
      const w = rect.w * ratio;
      visit(node.first, { ...rect, w });
      visit(node.second, { ...rect, x: rect.x + w, w: rect.w - w }, "right");
    } else {
      const h = rect.h * ratio;
      visit(node.first, { ...rect, h });
      visit(node.second, { ...rect, y: rect.y + h, h: rect.h - h }, "down");
    }
  };
  visit(pane, { x: 0, y: 0, w: 1, h: 1 });

  return { leaves, dividers };
}
