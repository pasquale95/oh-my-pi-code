// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { editPaths, editedFiles, fileNames, parseDiff } from "./edit-changes";

describe("editPaths", () => {
  test("lists only the opened files of a sloppy edit", () => {
    // The find line looks like the header of another dialect.
    const input = [
      "@@:open src/a.ts",
      "@@:find",
      "[src/c.ts]",
      "@@:rep",
      "const x = 1;",
      "@@:open src/b.ts",
      "@@:find",
      "return 0;",
      "@@:rep",
      "return x;",
    ].join("\n");

    // Only the files named by open headers are listed.
    expect(editPaths({ input })).toEqual(["src/a.ts", "src/b.ts"]);
  });

  test("lists every file of a heredoc-wrapped apply_patch", () => {
    // The parser also accepts an indented Begin marker inside the wrapper.
    for (const begin of ["*** Begin Patch", "  *** Begin Patch"]) {
      const input = [
        "<<'EOF'",
        begin,
        "*** Update File: src/a.ts",
        "@@",
        "-const x = 0;",
        "+const x = 1;",
        "*** Add File: src/b.ts",
        "+export {};",
        "*** End Patch",
        "EOF",
      ].join("\n");

      // Both the updated and the added file are listed.
      expect(editPaths({ input })).toEqual(["src/a.ts", "src/b.ts"]);
    }
  });

  test("lists each hashline header and structured path once", () => {
    // Repeated paths are listed once, and no arguments give no paths.
    expect(editPaths({ _input: "[a.ts#ABCD]\n+x\n[b.ts#1234]\n[b.ts#1234]" })).toEqual([
      "a.ts",
      "b.ts",
    ]);
    expect(editPaths({ edits: [{ path: "a.ts" }, { path: "b.ts" }, { path: "a.ts" }] })).toEqual([
      "a.ts",
      "b.ts",
    ]);
    expect(editPaths(undefined)).toEqual([]);
  });
});

test("reads numbers, signs and gaps from omp's compact diff", () => {
  // Code that itself starts with a sign or holds a bar keeps its text.
  expect(parseDiff(" 9|a | b\n\n-10|-x\n+10|\t+1|y")).toEqual([
    { kind: "context", line: "9", text: "a | b" },
    { kind: "gap", text: "" },
    { kind: "del", line: "10", text: "-x" },
    { kind: "add", line: "10", text: "\t+1|y" },
  ]);
  expect(parseDiff("")).toEqual([]);
});

describe("editedFiles", () => {
  // A call that edits two files, and omp's result for the first.
  const args = { edits: [{ path: "src/a.ts" }, { path: "../other/b.ts" }] };
  const first = { path: "/work/src/a.ts", diff: "-1|x\n+1|y\n+2|z", firstChangedLine: 1 };

  test("shows omp's absolute paths as the call wrote them, and counts lines", () => {
    // The second file is new and outside the workspace.
    const second = { path: "/other/b.ts", diff: "+1|x", op: "create" };

    // Both results are read back as edited files.
    const files = editedFiles(args, { details: { perFileResults: [first, second] } }, true);

    // Each has the path as written and its line counts.
    expect(files).toMatchObject([
      { path: "/work/src/a.ts", label: "src/a.ts", added: 2, removed: 1, firstChangedLine: 1 },
      { path: "/other/b.ts", label: "../other/b.ts", added: 1, operation: "create" },
    ]);
  });

  test("tells a root file from its namesake in a folder, whichever the call names first", () => {
    // Both absolute paths end in the root file's name.
    const paths = ["package.json", "packages/a/package.json"];
    const details = { perFileResults: paths.map((path) => ({ path: `/work/${path}`, diff: "" })) };

    // Each file keeps its own name in either order.
    for (const order of [paths, paths.toReversed()]) {
      const call = { edits: order.map((path) => ({ path })) };
      expect(editedFiles(call, { details }, true).map((file) => file.label)).toEqual(paths);
    }
  });

  test("lists files still to come only while the edit runs", () => {
    // Only the first file has a result so far.
    const partial = { details: { perFileResults: [first] } };

    // The other file shows as pending while running and is dropped once done.
    expect(editedFiles(args, partial, false).map((file) => [file.label, file.isPending])).toEqual([
      ["src/a.ts", false],
      ["../other/b.ts", true],
    ]);
    expect(editedFiles(args, partial, true)).toHaveLength(1);
  });

  test("names both ends of a rename, whichever way omp reports it", () => {
    // omp names the old path either in the result or only in the call.
    const call = { path: "src/a.ts" };
    for (const details of [
      {
        path: "/work/src/new.ts",
        sourcePath: "/work/src/a.ts",
        move: "/work/src/new.ts",
        diff: "",
      },
      { path: "/work/src/a.ts", move: "/work/src/new.ts", diff: "" },
    ]) {
      // Both shapes show the new path and where it came from.
      expect(editedFiles(call, { details }, true)).toMatchObject([
        { path: "/work/src/new.ts", renamedFrom: "src/a.ts" },
      ]);
    }
  });

  test("does not list a renamed file's old path as still to come", () => {
    // The rename is done while the call's second file is still to come.
    const call = { edits: [{ path: "src/a.ts" }, { path: "src/b.ts" }] };
    const renamed = { path: "/work/src/a.ts", move: "/work/src/new.ts", diff: "" };

    // Only the second file is pending.
    const files = editedFiles(call, { details: { perFileResults: [renamed] } }, false);
    expect(files.map((file) => [file.renamedFrom ?? file.label, file.isPending])).toEqual([
      ["src/a.ts", false],
      ["src/b.ts", true],
    ]);
  });

  test("does not blame one file when a call for several failed as a whole", () => {
    // A failure that names no file lists none.
    expect(editedFiles(args, { details: { diff: "", errorKind: "parse" } }, true)).toEqual([]);
  });
});

test("names files by what tells them apart and counts a long list", () => {
  // Same names get their folder, and a fifth file turns the tail into a count.
  expect(fileNames(["ui/a/index.ts", "ui/b/index.ts", "ui/c.ts"])).toBe(
    "a/index.ts, b/index.ts, c.ts",
  );
  expect(fileNames(["a.ts", "b.ts", "c.ts", "d.ts"])).toBe("a.ts, b.ts, c.ts, d.ts");
  expect(fileNames(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"])).toBe(
    "a.ts, b.ts, c.ts, 2 more files",
  );
});
