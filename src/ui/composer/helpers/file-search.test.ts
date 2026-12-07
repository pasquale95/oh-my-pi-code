// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { searchFiles } from "./file-search";

describe("searchFiles", () => {
  test("matches ordered filename characters without accepting a reordered query", () => {
    expect(searchFiles(["src/App.tsx"], "apts", 10)).toEqual(["src/App.tsx"]);
    expect(searchFiles(["src/App.tsx"], "tsap", 10)).toEqual([]);
  });

  test("prefers a filename match over an equally ranked directory match", () => {
    expect(searchFiles(["src/APP/entry.ts", "nested/my-app-file.ts"], "app", 10)).toEqual([
      "nested/my-app-file.ts",
      "src/APP/entry.ts",
    ]);
  });

  test("ranks a directory prefix above a fuzzy filename match", () => {
    expect(searchFiles(["src/App.tsx", "resource.ts"], "src", 1)).toEqual(["src/App.tsx"]);
  });

  test("keeps a stronger directory match when the filename also matches more weakly", () => {
    expect(searchFiles(["other-src.ts", "src/config/xxsrc-file.ts"], "src", 1)).toEqual([
      "src/config/xxsrc-file.ts",
    ]);
  });

  test("applies the result cap after ranking every path", () => {
    expect(searchFiles(["src/my-app-file.ts", "src/App.tsx"], "app", 1)).toEqual(["src/App.tsx"]);
  });

  test("matches filenames without regard to case", () => {
    expect(searchFiles(["src/App.TSX"], "aPtS", 10)).toEqual(["src/App.TSX"]);
  });

  test("treats glob metacharacters in the query literally", () => {
    expect(searchFiles(["src/[a*b].ts"], "[a*b]", 10)).toEqual(["src/[a*b].ts"]);
  });

  test("slices the original listing for an empty query", () => {
    expect(searchFiles(["a.ts", "b.ts"], "", 1)).toEqual(["a.ts"]);
  });

  test("matches a query that spans path segments", () => {
    expect(searchFiles(["src/App.tsx"], "srcapp", 10)).toEqual(["src/App.tsx"]);
  });

  test("matches slash and backslash queries against Windows paths while returning original paths", () => {
    // Search Windows relative and absolute paths with both separator styles.
    const paths = ["src\\components\\App.tsx", "C:\\repo-b\\src\\index.ts"];
    expect(searchFiles(paths, "src/comp", 10)).toEqual(["src\\components\\App.tsx"]);
    expect(searchFiles(paths, "src\\ind", 10)).toEqual(["C:\\repo-b\\src\\index.ts"]);
  });

  test("ranks exact, prefix, substring, and fuzzy matches by gaps", () => {
    expect(
      searchFiles(["a---p---p.ts", "my-app.ts", "app.ts", "a-p-p.ts", "app"], "app", 10),
    ).toEqual(["app", "app.ts", "my-app.ts", "a-p-p.ts", "a---p---p.ts"]);
  });

  test("preserves source order for equally ranked matches", () => {
    expect(searchFiles(["src/alpha.ts", "lib/alpha.ts"], "alp", 10)).toEqual([
      "src/alpha.ts",
      "lib/alpha.ts",
    ]);
  });
});
