// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ClipboardEvent } from "react";

// A reference of a sent message; the message box copies its own text.
const REFERENCE = ".omp-bubble-body .omp-mention";

// Puts the short names of the last copy back, when that has not happened yet.
let pendingRestore: (() => void) | undefined;

/**
 * Finds the reference that holds one end of a selection.
 *
 * @param node the node the selection starts or ends in
 * @returns the reference, or null outside of one
 */
function referenceAround(node: Node): Element | null {
  return (node instanceof Element ? node : node.parentElement)?.closest(REFERENCE) ?? null;
}

/**
 * Makes a copied selection hold the text omp received instead of the short
 * names shown for it. A reference the selection cuts through counts as whole,
 * but letters picked out of a single name are copied as they are.
 *
 * The browser still does the copying, so the rest of the selection keeps its
 * line breaks and formatting: the written text only stands in the page until
 * the browser has read it, right after this event.
 *
 * @param event the copy event of the conversation
 */
export function copyWrittenReferences({ currentTarget }: ClipboardEvent<HTMLElement>): void {
  pendingRestore?.();
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return;
  }

  // Part of one name is just a word.
  const range = selection.getRangeAt(0).cloneRange();
  const first = referenceAround(range.startContainer);
  const last = referenceAround(range.endContainer);
  if (first && first === last && range.toString() !== first.textContent) {
    return;
  }

  // Take in a reference that is cut through, and leave out one that is only touched at its edge.
  if (first) {
    const part = range.cloneRange();
    part.setEndAfter(first);
    if (part.toString()) {
      range.setStartBefore(first);
    } else {
      range.setStartAfter(first);
    }
  }
  if (last) {
    const part = range.cloneRange();
    part.setStartBefore(last);
    if (part.toString()) {
      range.setEndAfter(last);
    } else {
      range.setEndBefore(last);
    }
  }
  const references = Array.from(currentTarget.querySelectorAll<HTMLElement>(REFERENCE)).filter(
    (reference) => range.intersectsNode(reference),
  );
  if (references.length === 0) {
    return;
  }

  // The name is the last child, after the icon; the tooltip holds the written text.
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  const names = references.map((reference) => {
    const name = reference.lastChild!;
    const label = name.textContent;
    name.textContent = reference.title;

    return { name, label };
  });
  selection.removeAllRanges();
  selection.addRange(range);

  // Afterwards the page shows the names again, with the same selection unless a new one was made.
  const restore = () => {
    clearTimeout(timer);
    pendingRestore = undefined;
    for (const { name, label } of names) {
      name.textContent = label;
    }
    const isUnchanged =
      selection.anchorNode === range.startContainer &&
      selection.anchorOffset === range.startOffset &&
      selection.focusNode === range.endContainer &&
      selection.focusOffset === range.endOffset;
    if (isUnchanged && anchorNode && focusNode) {
      selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    }
  };
  const timer = setTimeout(restore);
  pendingRestore = restore;
}
