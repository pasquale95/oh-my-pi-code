// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { continueList } from "./continue-list";

/**
 * Presses a new line in a draft written with `|` as the caret, applying the
 * edit the way the composer does.
 *
 * @param draft the draft with one `|` marking the caret
 * @returns the new draft with `|` at the new caret, or undefined for a plain newline
 */
function newline(draft: string): string | undefined {
  // Split the caret marker out of the draft.
  const caret = draft.indexOf("|");
  const text = draft.slice(0, caret) + draft.slice(caret + 1);
  const edit = continueList(text, caret, caret);
  if (!edit) {
    return undefined;
  }

  // Replace the span and mark the new caret.
  const next = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);

  return `${next.slice(0, edit.caret)}|${next.slice(edit.caret)}`;
}

describe("continueList", () => {
  test.each([
    ["- apple|", "- apple\n- |"],
    ["* apple|", "* apple\n* |"],
    ["1. one|", "1. one\n2. |"],
    ["1) one|", "1) one\n2) |"],
    ["- [x] done|", "- [x] done\n- [ ] |"],
    ["> quote|", "> quote\n> |"],
    ["- a\n  - b|", "- a\n  - b\n  - |"],
    ["steps:\n1. one|", "steps:\n1. one\n2. |"],
  ])("continues %j", (draft, expected) => {
    expect(newline(draft)).toBe(expected);
  });

  test("ends the list on an empty item", () => {
    expect(newline("- apple\n- |")).toBe("- apple\n|");
    expect(newline("1. one\n2. |")).toBe("1. one\n|");
  });

  test("moves an empty nested item out one level", () => {
    expect(newline("- a\n  - b\n  - |")).toBe("- a\n  - b\n- |");
  });

  test("splits the item at a caret inside the line", () => {
    expect(newline("- app|le")).toBe("- app\n- |le");
  });

  test("renumbers the ordered items below in one span", () => {
    const caret = "1. one".length;
    const edit = continueList("1. one\n2. two\n3. three", caret, caret);

    expect(edit).toEqual({ from: 6, to: 15, insert: "\n2. \n3. two\n4", caret: 10 });
  });

  test.each([["plain text|"], ["```\n- inside a fence|\n```"]])(
    "leaves %j to a plain newline",
    (draft) => {
      expect(newline(draft)).toBeUndefined();
    },
  );

  test("leaves a selection to a plain newline", () => {
    expect(continueList("- apple", 2, 5)).toBeUndefined();
  });

  test("continues and renumbers a list far into a long draft", () => {
    // Put the list past the part a fresh parser state covers on its own.
    const prose = "word ".repeat(1000);
    const items = Array.from({ length: 300 }, (_, index) => `${index + 1}. item`).join("\n");
    const draft = `${prose}\n\n${items}`;
    const caret = draft.indexOf("\n", prose.length + 2);

    const edit = continueList(draft, caret, caret);
    const next = draft.slice(0, edit!.from) + edit!.insert + draft.slice(edit!.to);

    expect(next.endsWith("301. item")).toBe(true);
  });
});
