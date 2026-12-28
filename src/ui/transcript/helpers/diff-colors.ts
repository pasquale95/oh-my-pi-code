// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { highlightLines, isHighlightable, type HighlightedToken } from "../rendering/highlight";
import type { DiffRow } from "./edit-changes";

/**
 * Colors the code of a diff for the language of its file. A diff that cannot be colored stays plain.
 *
 * @param rows the diff's lines
 * @param path the file's path, which names the language
 * @returns the colored pieces of each line by its index; lines without an entry stay plain
 */
export function colorDiff(
  rows: readonly DiffRow[],
  path: string,
): (readonly HighlightedToken[] | undefined)[] {
  const colors: (readonly HighlightedToken[] | undefined)[] = [];
  if (rows.length === 0) {
    return colors;
  }

  try {
    const language = languageOf(path);
    if (language === undefined) {
      return colors;
    }

    // The lines on both sides of a gap do not follow each other, so each hunk is colored alone.
    let start = 0;
    for (let end = 0; end <= rows.length; end++) {
      if (end === rows.length || rows[end]!.kind === "gap") {
        colorHunk(rows, start, end, language, colors);
        start = end + 1;
      }
    }
  } catch {
    // Colors are decoration, so a failing highlighter must not take the diff with it.
    return [];
  }

  return colors;
}

/**
 * Colors one hunk as two texts, the file before and after the edit, so a comment or string opened
 * on one side does not reach the other.
 *
 * @param rows the diff's lines
 * @param start the hunk's first line
 * @param end the line after the hunk's last one
 * @param language the language to highlight
 * @param colors receives the colored pieces by line index
 */
function colorHunk(
  rows: readonly DiffRow[],
  start: number,
  end: number,
  language: string,
  colors: (readonly HighlightedToken[] | undefined)[],
): void {
  // Unchanged lines are on both sides and keep the colors of the new one, which comes last.
  for (const otherSide of ["add", "del"]) {
    const side: number[] = [];
    for (let index = start; index < end; index++) {
      if (rows[index]!.kind !== otherSide) {
        side.push(index);
      }
    }
    if (side.length === 0) {
      continue;
    }
    const lines = highlightLines(side.map((index) => rows[index]!.text).join("\n"), language);
    side.forEach((index, at) => {
      colors[index] = lines[at];
    });
  }
}

/**
 * Finds the language of a file by its extension, or by its whole name for one like Makefile.
 *
 * @param path the file's path
 * @returns a language the highlighter knows, or undefined
 */
function languageOf(path: string): string | undefined {
  const name = path.split(/[\\/]/).at(-1)!.toLowerCase();

  return [name.split(".").at(-1)!, name].find(isHighlightable);
}
