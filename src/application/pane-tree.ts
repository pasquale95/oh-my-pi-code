// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { EVEN_PANE_RATIO, paneConversationIds } from "../protocol/pane-tree";
import type { Pane } from "../protocol/webview-messages";

/** A direction focus can move in, as the user sees the panes. */
export type FocusMove = "left" | "right" | "up" | "down";

type SplitPane = Extract<Pane, { kind: "split" }>;
type Side = "first" | "second";

// A move crosses a split of its axis, leaving the pane from the given side of that split.
const MOVES: Record<FocusMove, { axis: SplitPane["direction"]; leaving: Side }> = {
  left: { axis: "right", leaving: "second" },
  right: { axis: "right", leaving: "first" },
  up: { axis: "down", leaving: "second" },
  down: { axis: "down", leaving: "first" },
};

// The move from one side of a split to the other, which is how focus passes to a closed pane's sibling.
const TOWARDS_SIBLING: Record<SplitPane["direction"], Record<Side, FocusMove>> = {
  right: { first: "right", second: "left" },
  down: { first: "down", second: "up" },
};

/**
 * Splits a leaf: the leaf becomes the first pane and a new conversation the second, at an even ratio.
 *
 * @param root the root of the tree
 * @param conversationId the leaf to split; an unknown leaf leaves the tree unchanged
 * @param direction `right` puts the panes side by side, `down` stacks them
 * @param splitId identity of the new split
 * @param newConversationId the conversation shown by the new pane
 * @returns the new tree
 */
export function splitLeaf(
  root: Pane,
  conversationId: string,
  direction: SplitPane["direction"],
  splitId: string,
  newConversationId: string,
): Pane {
  return replaceLeaf(root, conversationId, (leaf) => ({
    kind: "split",
    id: splitId,
    direction,
    ratio: EVEN_PANE_RATIO,
    first: leaf,
    second: { kind: "conversation", conversationId: newConversationId },
  }))!;
}

/**
 * Removes a leaf. Its parent split is replaced by the sibling, so no split is ever left with
 * one child.
 *
 * @param root the root of the tree
 * @param conversationId the leaf to remove; an unknown leaf leaves the tree unchanged
 * @returns the new tree, or undefined when the removed leaf was the whole tree
 */
export function removeLeaf(root: Pane, conversationId: string): Pane | undefined {
  return replaceLeaf(root, conversationId, () => undefined);
}

/**
 * Changes the ratio of one split.
 *
 * @param root the root of the tree
 * @param splitId the split to change
 * @param ratio the share of the split the first pane takes
 * @returns the new tree, or the same tree when the split is unknown or already has the ratio
 */
export function resizeSplit(root: Pane, splitId: string, ratio: number): Pane {
  if (root.kind === "conversation") {
    return root;
  }
  if (root.id === splitId) {
    return root.ratio === ratio ? root : { ...root, ratio };
  }
  const first = resizeSplit(root.first, splitId, ratio);
  const second = resizeSplit(root.second, splitId, ratio);

  return first === root.first && second === root.second ? root : { ...root, first, second };
}

/**
 * Finds the leaf that takes the focus when a leaf closes: the most recently focused leaf of the
 * sibling pane, else the leaf of it that touches the closed pane.
 *
 * @param root the root of the tree, with the leaf still in it
 * @param conversationId the leaf about to close
 * @param recency focus order of leaves; a higher value was focused later
 * @returns the leaf to focus, or undefined when the leaf has no sibling
 */
export function closeTarget(
  root: Pane,
  conversationId: string,
  recency: ReadonlyMap<string, number>,
): string | undefined {
  const parent = pathTo(root, conversationId)?.at(-1);
  if (!parent) {
    return undefined;
  }
  const { split, side } = parent;

  return enter(split[other(side)], TOWARDS_SIBLING[split.direction][side], recency);
}

/**
 * Finds the leaf a focus move reaches. It follows the tree, not pixels: the move goes up to the
 * nearest split of its axis that the leaf is on the leaving side of, then down the other side.
 *
 * @param root the root of the tree
 * @param conversationId the focused leaf
 * @param move the direction to move in
 * @param recency focus order of leaves; a higher value was focused later
 * @returns the leaf to focus, or undefined at the edge of the tree
 */
export function neighbour(
  root: Pane,
  conversationId: string,
  move: FocusMove,
  recency: ReadonlyMap<string, number>,
): string | undefined {
  if (!Object.hasOwn(MOVES, move)) {
    return undefined;
  }
  const { axis, leaving } = MOVES[move];
  const hop = pathTo(root, conversationId)?.findLast(
    ({ split, side }) => split.direction === axis && side === leaving,
  );

  return hop && enter(hop.split[other(hop.side)], move, recency);
}

/**
 * Rebuilds the tree with one leaf replaced, keeping every untouched pane as the same object.
 *
 * @param pane the root of the tree
 * @param conversationId the leaf to replace
 * @param replacement makes the pane that takes the leaf's place; undefined removes the leaf
 * @returns the new tree, or undefined when the whole tree was removed
 */
function replaceLeaf(
  pane: Pane,
  conversationId: string,
  replacement: (leaf: Pane) => Pane | undefined,
): Pane | undefined {
  if (pane.kind === "conversation") {
    return pane.conversationId === conversationId ? replacement(pane) : pane;
  }
  const first = replaceLeaf(pane.first, conversationId, replacement);
  const second = replaceLeaf(pane.second, conversationId, replacement);
  if (!first || !second) {
    return first ?? second;
  }

  return first === pane.first && second === pane.second ? pane : { ...pane, first, second };
}

/**
 * Lists the splits above a leaf with the side of each the leaf is on.
 *
 * @param pane the root of the tree
 * @param conversationId the leaf to find
 * @returns the splits from the root down, empty for a lone leaf, undefined when the leaf is not in the tree
 */
function pathTo(
  pane: Pane,
  conversationId: string,
): { split: SplitPane; side: Side }[] | undefined {
  if (pane.kind === "conversation") {
    return pane.conversationId === conversationId ? [] : undefined;
  }
  for (const side of ["first", "second"] as const) {
    const rest = pathTo(pane[side], conversationId);
    if (rest) {
      return [{ split: pane, side }, ...rest];
    }
  }

  return undefined;
}

/**
 * Names the other child of a split.
 *
 * @param side one child of a split
 * @returns the opposite child
 */
function other(side: Side): Side {
  return side === "first" ? "second" : "first";
}

/**
 * Picks the leaf to focus when a move enters a pane: the last focused one, else the nearest.
 *
 * @param pane the pane being entered
 * @param move the direction of the move that enters it
 * @param recency focus order of leaves; a higher value was focused later
 * @returns the conversation id of the leaf to focus
 */
function enter(pane: Pane, move: FocusMove, recency: ReadonlyMap<string, number>): string {
  let latest: string | undefined;
  for (const id of paneConversationIds(pane)) {
    if (recency.has(id) && (latest === undefined || recency.get(id)! > recency.get(latest)!)) {
      latest = id;
    }
  }

  return latest ?? nearest(pane, move);
}

/**
 * Finds the leaf at the edge a move enters from. A split across the move has two such leaves
 * and the tree cannot tell which is closer, so its first pane wins.
 *
 * @param pane the pane being entered
 * @param move the direction of the move that enters it
 * @returns the conversation id of the leaf
 */
function nearest(pane: Pane, move: FocusMove): string {
  if (pane.kind === "conversation") {
    return pane.conversationId;
  }
  const { axis, leaving } = MOVES[move];

  return nearest(pane[pane.direction === axis ? leaving : "first"], move);
}
