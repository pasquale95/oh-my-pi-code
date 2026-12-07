// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type { SessionTree, SessionTreeNode } from "../../../protocol/webview-messages";
import { branchRows, listRows, searchRows, treeRows, type TreeRow } from "./tree-rows";

function node(
  id: string,
  parentId: string | null,
  onActivePath: boolean,
  extra: Partial<SessionTreeNode> = {},
): SessionTreeNode {
  return { id, parentId, text: `msg ${id}`, onActivePath, tip: id, ...extra };
}

function tree(...nodes: SessionTreeNode[]): SessionTree {
  return { sessionId: "s", nodes };
}

// Shorthand for assertions: id, kind, column and size of every row.
function shape(rows: readonly TreeRow[]) {
  return rows.map((row) => [row.node.id, row.kind, row.column, row.size]);
}

// Draws each row's graph as text: per column `|` full, `'` upper half, `,` lower half, `.` none,
// then `\` when the dot joins the previous column with a curve.
function graph(rows: readonly TreeRow[]) {
  return rows.map(
    (row) =>
      `${row.node.id} ${row.rails
        .map(({ up, down }) => (up && down ? "|" : up ? "'" : down ? "," : "."))
        .join("")}${row.elbow ? "\\" : ""}`,
  );
}

const NONE: ReadonlySet<string> = new Set();

// A -> B -> E on the active path; C -> D is a branch under B.
const FORKED = tree(
  node("A", null, true),
  node("B", "A", true),
  node("C", "B", false),
  node("D", "C", false),
  node("E", "B", true),
);

// A -> F on the active path; under A, a branch B whose chain is D -> E, with C forking from B.
const NESTED = tree(
  node("A", null, true),
  node("B", "A", false),
  node("C", "B", false),
  node("D", "B", false),
  node("E", "D", false),
  node("F", "A", true),
);

describe("branchRows", () => {
  test("lists active messages newest first and skips other branches", () => {
    // Arrange an active path A -> C with B on another branch.
    const session = tree(node("A", null, true), node("B", "A", false), node("C", "A", true));

    // List the branch picker's rows.
    const rows = branchRows(session);

    // Only the active messages appear, newest first.
    expect(rows.map((row) => row.id)).toEqual(["C", "A"]);
  });
});

describe("listRows", () => {
  test("joins consecutive rows only when they follow each other", () => {
    // Arrange three messages on one path.
    const nodes = [node("A", null, true), node("B", "A", true), node("C", "B", true)];

    // Lay them out as a joined path and as search results.
    const linked = listRows(nodes, true);
    const unlinked = listRows(nodes, false);

    // Only the path draws a line between its rows.
    expect(graph(linked)).toEqual(["A ,", "B |", "C '"]);
    expect(graph(unlinked)).toEqual(["A .", "B .", "C ."]);
  });
});

describe("treeRows", () => {
  test("a linear session is one joined line, oldest first", () => {
    // Arrange a session with no branches.
    const session = tree(node("A", null, true), node("B", "A", true));

    // Lay it out.
    const rows = treeRows(session, NONE);

    // Both messages share the first column and one line.
    expect(shape(rows)).toEqual([
      ["A", "active", 0, undefined],
      ["B", "active", 0, undefined],
    ]);
    expect(graph(rows)).toEqual(["A ,..", "B '.."]);
  });

  test("a branch folds right after its fork point, one column in, joined by a curve", () => {
    // Lay out a session with a branch under its second message.
    const rows = treeRows(FORKED, NONE);

    // The branch is one folded row after B; the main line runs past it to E.
    expect(shape(rows)).toEqual([
      ["A", "active", 0, undefined],
      ["B", "active", 0, undefined],
      ["C", "branch", 1, 2],
      ["E", "active", 0, undefined],
    ]);
    expect(graph(rows)).toEqual(["A ,..", "B |..", "C |..\\", "E '.."]);
  });

  test("the last branch under a message ends the line with its curve", () => {
    // Arrange a branch under the last active message.
    const session = tree(node("A", null, true), node("B", "A", false));

    // Lay it out.
    const rows = treeRows(session, NONE);

    // The line stops where the curve to the branch begins.
    expect(graph(rows)).toEqual(["A ,..", "B '..\\"]);
  });

  test("an unfolded branch runs in its own column with its forks folded one column further", () => {
    // Lay out the nested session with branch B unfolded.
    const rows = treeRows(NESTED, new Set(["B"]));

    // B's chain runs in column 1 and passes its folded fork C on the way to D and E.
    expect(shape(rows)).toEqual([
      ["A", "active", 0, undefined],
      ["B", "branch", 1, 4],
      ["C", "branch", 2, 1],
      ["D", "inner", 1, undefined],
      ["E", "inner", 1, undefined],
      ["F", "active", 0, undefined],
    ]);
    expect(graph(rows)).toEqual(["A ,..", "B |,.\\", "C ||.\\", "D ||.", "E |'.", "F '.."]);
  });

  test("a branch in the last column stays folded", () => {
    // Lay out the nested session asking to unfold both B and its fork C.
    const rows = treeRows(NESTED, new Set(["B", "C"]));

    // C cannot unfold, so no extra rows appear.
    expect(rows.find((row) => row.node.id === "C")?.foldable).toBe(false);
    expect(rows.map((row) => row.node.id)).toEqual(["A", "B", "C", "D", "E", "F"]);
  });

  test("off-path roots come first, folded and unattached", () => {
    // Arrange a second conversation root R next to the active one.
    const session = tree(node("A", null, true), node("R", null, false), node("S", "R", false));

    // Lay it out.
    const rows = treeRows(session, NONE);

    // R is a folded row before the active path, with no line to it.
    expect(shape(rows)).toEqual([
      ["R", "branch", 1, 2],
      ["A", "active", 0, undefined],
    ]);
    expect(graph(rows)).toEqual(["R ...", "A ..."]);
  });
});

describe("searchRows", () => {
  test("matches text and label across branches", () => {
    // Arrange messages on several branches, one matching by text and one by label.
    const nodes = [
      node("A", null, true, { text: "fix the parser" }),
      node("B", "A", false, { text: "other", label: "parser idea" }),
      node("C", "A", false, { text: "unrelated" }),
    ];

    // Search with a term and with an empty query.
    const matches = searchRows(nodes, "parser").map((row) => row.id);
    const all = searchRows(nodes, "");

    // The term finds both matches; an empty query keeps everything.
    expect(matches.toSorted()).toEqual(["A", "B"]);
    expect(all).toEqual(nodes);
  });
});
