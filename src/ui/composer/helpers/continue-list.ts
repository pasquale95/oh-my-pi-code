// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { insertNewlineContinueMarkupCommand, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, type Transaction } from "@codemirror/state";

// A draft that takes longer than this to parse gets a plain newline instead of a half-renumbered list.
const PARSE_TIMEOUT_MS = 50;

// An empty item ends the list instead of turning it into a loose list with blank lines.
const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false });

/**
 * One text edit that continues a markdown list, covering every change in a
 * single span so the browser records it as one undo step.
 */
export interface ListContinuation {
  // Start of the replaced span in the old text.
  readonly from: number;
  // End of the replaced span in the old text.
  readonly to: number;
  // Text that replaces the span.
  readonly insert: string;
  // Caret position in the new text.
  readonly caret: number;
}

/**
 * Works out what a new line at the caret does to a markdown list: it adds the
 * next marker (`-`, `2.`, `- [ ]`, `>`), ends the list on an empty item, moves
 * an empty nested item out one level, and renumbers the ordered items below.
 * CodeMirror's markdown parser decides, so code fences and plain text are left
 * alone.
 *
 * @param text the draft
 * @param start the selection start
 * @param end the selection end
 * @returns the edit, or undefined when a plain newline is right
 */
export function continueList(
  text: string,
  start: number,
  end: number,
): ListContinuation | undefined {
  // Parse the whole draft, so a list far below the first screenful is seen and fully renumbered.
  const initial = EditorState.create({
    doc: text,
    selection: EditorSelection.single(start, end),
    extensions: markdownLanguage,
  });
  if (!ensureSyntaxTree(initial, text.length, PARSE_TIMEOUT_MS)) {
    return undefined;
  }
  // An empty transaction stores the finished tree in the state, as CodeMirror's own forceParsing does.
  const state = initial.update({}).state;

  // Run the command headless and keep the transaction it would apply.
  let transaction = undefined as Transaction | undefined;
  continueMarkup({ state, dispatch: (tr) => (transaction = tr) });
  if (!transaction?.docChanged) {
    return undefined;
  }

  // Merge every change into one span, from the first change to the end of the last.
  let from = text.length;
  let toOld = 0;
  let toNew = 0;
  transaction.changes.iterChangedRanges((fromA, toA, _fromB, toB) => {
    from = Math.min(from, fromA);
    toOld = Math.max(toOld, toA);
    toNew = Math.max(toNew, toB);
  });

  return {
    from,
    to: toOld,
    insert: transaction.newDoc.sliceString(from, toNew),
    caret: transaction.newSelection.main.head,
  };
}
