// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { EditorView } from "@codemirror/view";
import { act } from "@testing-library/react";

/**
 * Finds the editor behind the message box.
 *
 * @param input the message box, as found by its role
 * @returns the editor
 */
function editorOf(input: Element): EditorView {
  const view = EditorView.findFromDOM(input as HTMLElement);
  if (!view) {
    throw new Error("The element is not the message box");
  }

  return view;
}

/**
 * Replaces the draft the way typing does, leaving the caret at a position. Like
 * the keyboard, it changes nothing while the message box is read-only.
 *
 * @param input the message box
 * @param text the new draft
 * @param cursor the caret position; the end by default
 */
export function typeDraft(input: Element, text: string, cursor = text.length): void {
  const view = editorOf(input);
  if (view.state.readOnly) {
    return;
  }
  act(() =>
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: cursor },
      userEvent: "input.type",
    }),
  );
}

/**
 * Reads the draft as omp would receive it, not as it is drawn.
 *
 * @param input the message box
 * @returns the plain text
 */
export function draftOf(input: Element): string {
  return editorOf(input).state.doc.toString();
}

/**
 * Selects a span of the draft, or places the caret when both ends are equal.
 *
 * @param input the message box
 * @param anchor where the selection starts
 * @param head where the selection ends and the caret stands
 */
export function selectDraft(input: Element, anchor: number, head = anchor): void {
  act(() => editorOf(input).dispatch({ selection: { anchor, head } }));
}

/**
 * Reads the selected span of the draft.
 *
 * @param input the message box
 * @returns where the selection starts and where the caret stands
 */
export function selectionOf(input: Element): [number, number] {
  const { anchor, head } = editorOf(input).state.selection.main;

  return [anchor, head];
}

/**
 * Tells whether the message box refuses edits.
 *
 * @param input the message box
 * @returns true while it is read-only
 */
export function isReadOnly(input: Element): boolean {
  return editorOf(input).state.readOnly;
}
