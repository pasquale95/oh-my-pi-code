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

/** An edge of the pane area, as the direction a pane sits toward. */
export type PaneSide = "left" | "right" | "up" | "down";

/** Where one conversation sits in the tab's pane area. */
interface LeafGeometry {
  readonly conversationId: string;
  readonly rect: PaneRect;
  // Its side of the split that holds it, which a pane slides in from and out to. A new pane is
  // always the second one, so it opens to the right or down.
  readonly side?: PaneSide;
}

/** The line between the two sides of one split. */
export interface DividerGeometry {
  readonly splitId: string;
  readonly direction: "right" | "down";
  // The whole split, which the divider spans and which its ratio divides.
  readonly rect: PaneRect;
  readonly ratio: number;
}

/** Where a tree's panes and dividers sit in the tab's pane area. */
interface PaneGeometry {
  readonly leaves: LeafGeometry[];
  readonly dividers: DividerGeometry[];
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
): PaneGeometry {
  const leaves: LeafGeometry[] = [];
  const dividers: DividerGeometry[] = [];

  // Visit a node with its rectangle; a split divides it between its two children.
  const visit = (node: Pane, rect: PaneRect, side?: PaneSide): void => {
    if (node.kind === "conversation") {
      leaves.push({ conversationId: node.conversationId, rect, side });

      return;
    }
    const ratio = clampRatio(node.id === resize?.splitId ? resize.ratio : node.ratio);
    dividers.push({ splitId: node.id, direction: node.direction, rect, ratio });
    if (node.direction === "right") {
      const w = rect.w * ratio;
      visit(node.first, { ...rect, w }, "left");
      visit(node.second, { ...rect, x: rect.x + w, w: rect.w - w }, "right");
    } else {
      const h = rect.h * ratio;
      visit(node.first, { ...rect, h }, "up");
      visit(node.second, { ...rect, y: rect.y + h, h: rect.h - h }, "down");
    }
  };
  visit(pane, { x: 0, y: 0, w: 1, h: 1 });

  return { leaves, dividers };
}

/**
 * Computes where everything on screen ends up when a pane closes: the survivors at their
 * new place, the closed pane just past its own edge, and its divider on that edge. The
 * order is the one from before the close, so a view keyed by it is never reordered.
 *
 * @param before the tree that still holds the closed pane
 * @param after the tree without it
 * @returns the leaves and the dividers of the tree before the close, at their final places
 */
export function closingGeometry(before: Pane, after: Pane): PaneGeometry {
  const old = paneGeometry(before);
  const next = paneGeometry(after);
  const kept = new Map(next.leaves.map((leaf) => [leaf.conversationId, leaf]));
  const keptDividers = new Map(next.dividers.map((divider) => [divider.splitId, divider]));

  // Move the closed pane by its own size toward its side.
  const leaves = old.leaves.map((leaf) => {
    const { rect, side } = leaf;
    const dx = side === "left" ? -rect.w : side === "right" ? rect.w : 0;
    const dy = side === "up" ? -rect.h : side === "down" ? rect.h : 0;

    return (
      kept.get(leaf.conversationId) ?? {
        ...leaf,
        rect: { ...rect, x: rect.x + dx, y: rect.y + dy },
      }
    );
  });

  // The closed pane's divider follows the edge it shares with the survivors.
  const side = old.leaves.find((leaf) => !kept.has(leaf.conversationId))?.side;
  const ratio = side === "left" || side === "up" ? 0 : 1;
  const dividers = old.dividers.map(
    (divider) => keptDividers.get(divider.splitId) ?? { ...divider, ratio },
  );

  return { leaves, dividers };
}
