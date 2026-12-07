// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { SessionTree, SessionTreeNode } from "../../../protocol/webview-messages";
import { searchByFields } from "../../helpers/field-search";

/** Dot column of a row: the active path, a branch off it, or a fork inside an unfolded branch. */
type TreeColumn = 0 | 1 | 2;

/** Whether a column's line crosses the upper and the lower half of a row. */
interface RailSegment {
  readonly up: boolean;
  readonly down: boolean;
}

/**
 * One row of the tree picker.
 */
export interface TreeRow {
  // The user message the row stands for.
  readonly node: SessionTreeNode;
  // `active` is on the path to the active leaf, `branch` heads an off-path branch, and
  // `inner` continues an unfolded branch.
  readonly kind: "active" | "branch" | "inner";
  // Column the row's dot sits in.
  readonly column: TreeColumn;
  // Messages in the branch, counted on `branch` rows only.
  readonly size?: number;
  // Whether Right can unfold the row: branch rows short of the last column.
  readonly foldable: boolean;
  // The lines crossing the row in each column, joining every dot to the one it follows.
  readonly rails: readonly RailSegment[];
  // Whether the dot joins the line of the column before it with a curve: a branch's first message.
  readonly elbow: boolean;
}

// The deepest column; a branch there stays folded and is reached through search or Enter.
const LAST_COLUMN: TreeColumn = 2;

/**
 * Lists messages as one column, joined by a line when they follow each other.
 *
 * @param nodes the messages in display order
 * @param linked whether consecutive rows are joined, as on one branch; a search result is not
 * @returns rows in the first column, every message marked active or branch by its path
 */
export function listRows(nodes: readonly SessionTreeNode[], linked: boolean): readonly TreeRow[] {
  return nodes.map((node, index) => ({
    node,
    kind: node.onActivePath ? "active" : "branch",
    column: 0,
    foldable: false,
    rails: [{ up: linked && index > 0, down: linked && index < nodes.length - 1 }],
    elbow: false,
  }));
}

/**
 * Lists the messages of the active path for the branch picker.
 *
 * @param tree the session tree
 * @returns the active-path messages, newest first
 */
export function branchRows(tree: SessionTree): readonly SessionTreeNode[] {
  return tree.nodes.filter((node) => node.onActivePath).reverse();
}

/**
 * Lays the tree out for the tree picker: the active path oldest first in the first column, with
 * one folded row for each branch right after the message it starts under, one column in. An
 * unfolded branch shows its newest chain in its own column, and its forks fold in the next one.
 *
 * @param tree the session tree
 * @param expanded ids of the branches that are unfolded
 * @returns the visible rows in display order
 */
export function treeRows(tree: SessionTree, expanded: ReadonlySet<string>): readonly TreeRow[] {
  // Group messages under their parent, keeping append order.
  const children = new Map<string | null, SessionTreeNode[]>();
  for (const node of tree.nodes) {
    const siblings = children.get(node.parentId) ?? [];
    siblings.push(node);
    children.set(node.parentId, siblings);
  }

  // Count each subtree once, so folded rows can show their size.
  const sizes = new Map<string, number>();
  const sizeOf = (node: SessionTreeNode): number => {
    const known = sizes.get(node.id);
    if (known !== undefined) {
      return known;
    }
    const size = (children.get(node.id) ?? []).reduce((sum, child) => sum + sizeOf(child), 1);
    sizes.set(node.id, size);

    return size;
  };

  // Each placed row remembers the row its line comes from, or -1 when nothing is above it.
  const placed: { row: Omit<TreeRow, "rails" | "elbow">; from: number }[] = [];

  // Follows one chain: the active child on the active path, else the newest child. Other
  // children are folded branches placed right after the message they start under.
  const walk = (
    head: SessionTreeNode,
    headKind: TreeRow["kind"],
    column: TreeColumn,
    from: number,
  ) => {
    let node: SessionTreeNode | undefined = head;
    let kind = headKind;
    let link = from;
    while (node) {
      const index = placed.length;
      const foldable = kind === "branch" && column < LAST_COLUMN;
      placed.push({
        row: { node, kind, column, foldable, ...(kind === "branch" ? { size: sizeOf(node) } : {}) },
        from: link,
      });
      if (kind === "branch" && !(foldable && expanded.has(node.id))) {
        return;
      }
      const kids: readonly SessionTreeNode[] = children.get(node.id) ?? [];
      const next: SessionTreeNode | undefined = node.onActivePath
        ? kids.find((kid) => kid.onActivePath)
        : kids.at(-1);
      for (const fork of kids) {
        if (fork !== next) {
          walk(fork, "branch", Math.min(column + 1, LAST_COLUMN) as TreeColumn, index);
        }
      }
      node = next;
      kind = node?.onActivePath ? "active" : "inner";
      link = index;
    }
  };

  // Off-path roots come first, folded and unattached; the active path follows.
  const roots = children.get(null) ?? [];
  const activeRoot = roots.find((root) => root.onActivePath);
  for (const root of roots) {
    if (root !== activeRoot) {
      walk(root, "branch", 1, -1);
    }
  }
  if (activeRoot) {
    walk(activeRoot, "active", 0, -1);
  }

  // Draw each link: down from the source dot, through the rows between, into the row's dot.
  const rails = placed.map(() =>
    Array.from({ length: LAST_COLUMN + 1 }, () => ({ up: false, down: false })),
  );
  const elbows = placed.map(() => false);
  placed.forEach(({ row, from }, index) => {
    const source = placed[from];
    if (!source) {
      return;
    }
    const column = source.row.column;
    rails[from]![column]!.down = true;
    for (let between = from + 1; between < index; between++) {
      rails[between]![column] = { up: true, down: true };
    }
    rails[index]![column]!.up = true;
    elbows[index] = column !== row.column;
  });

  return placed.map(({ row }, index) => ({ ...row, rails: rails[index]!, elbow: elbows[index]! }));
}

/**
 * Narrows messages by a search over their text and label.
 *
 * @param nodes the messages to search
 * @param query the search text; empty keeps every message in its own order
 * @returns the matching messages, best match first
 */
export function searchRows(
  nodes: readonly SessionTreeNode[],
  query: string,
): readonly SessionTreeNode[] {
  return searchByFields(nodes, query, (node) => [node.text, node.label ?? ""]);
}
