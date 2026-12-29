// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { afterAll, beforeAll, expect, test } from "bun:test";
import { installJsdom, removeJsdom } from "../../../../test/jsdom";
import { setSyntaxTheme } from "../rendering/highlight";
import { colorDiff } from "./diff-colors";
import { parseDiff } from "./edit-changes";

// The highlighter writes its color rules into the page. Another file may have left its own theme.
beforeAll(() => {
  installJsdom();
  setSyntaxTheme({ type: "dark" });
});

afterAll(removeJsdom);

/**
 * Colors a diff and reads the class of each line's first piece of code.
 *
 * @param diff omp's compact diff
 * @returns one class per line
 */
const firstColors = (diff: string) =>
  colorDiff(parseDiff(diff), "/work/a.ts").map((line) => line?.[0]?.className);

test("a comment opened on a removed line does not color the added side", () => {
  // Only the removed side opens a comment.
  const [removed, comment, added, context] = firstColors(
    "-1|/* old\n-2|const a = 1;\n+1|const a = 1;\n 3|const b = 2;",
  );

  // The second removed line is still inside the comment; the new side never was.
  expect(comment).toBe(removed!);
  expect(added).not.toBe(comment!);
  expect(context).toBe(added!);
});

test("a gap starts the colors afresh", () => {
  // A comment is left open before a gap.
  const colors = firstColors("+1|/* open\n\n+9|const a = 1;");

  // The line after the gap is colored as code, not as comment.
  expect(colors[0]).toBeDefined();
  expect(colors[2]).toBeDefined();
  expect(colors[2]).not.toBe(colors[0]!);
});

test("every line keeps its text, also when it is empty or looks like markup", () => {
  // A diff with tabs, markup characters, an empty line and a gap.
  const rows = parseDiff(' 1|\tif (a < b && c) {\n+2|\n+3|  return "<b>&amp;</b>";\n-3|}\n\n 9|x');

  // The diff is colored and each line's text is put back together.
  const colors = colorDiff(rows, "a.tsx");
  const texts = rows.map((_, index) => colors[index]?.map((token) => token.text).join("") ?? "");

  // No character is lost or changed.
  expect(texts).toEqual(rows.map((row) => row.text));
});

test("the file's name picks the language, and an unknown one stays plain", () => {
  // One added line that could belong to a Makefile.
  const rows = parseDiff("+1|all: build");

  // It is colored for a Makefile and left plain for unknown names.
  expect(colorDiff(rows, "C:\\work\\Makefile")[0]).toBeDefined();
  expect(colorDiff(rows, "/work/notes.unknown")[0]).toBeUndefined();
  expect(colorDiff(rows, "/work.ts/LICENSE")[0]).toBeUndefined();
});
