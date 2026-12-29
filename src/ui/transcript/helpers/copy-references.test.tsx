// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { copyWrittenReferences } from "./copy-references";
import { userMessageHtml } from "./user-message";

/**
 * Shows a sent message with a file and a pull request, followed by a reply.
 *
 * @returns the text of both references, the last text of the message and the reply's text
 */
function setup() {
  const html = userMessageHtml(
    "see @src/app.ts:L2-L4 and pr://acme/app/64 now",
    new Set(["src/app.ts"]),
  );
  const { container } = render(
    <div onCopy={copyWrittenReferences}>
      <div className="omp-bubble-body" dangerouslySetInnerHTML={html} />
      <p>the reply</p>
    </div>,
  );
  const [file, pull] = Array.from(
    container.querySelectorAll(".omp-mention"),
    (node) => node.lastChild!,
  );

  return {
    root: container.firstElementChild!,
    file: file!,
    pull: pull!,
    end: pull!.parentElement!.nextSibling!,
    reply: container.querySelector(":scope > div > p")!.firstChild!,
  };
}

/**
 * Selects from one place to another and copies.
 *
 * @param root the element that handles the copy
 * @param from the node and offset the selection starts at
 * @param to the node and offset it ends at
 * @returns the text the browser reads for the clipboard
 */
function copied(root: Element, from: [Node, number], to: [Node, number]): string {
  window.getSelection()!.setBaseAndExtent(...from, ...to);
  fireEvent.copy(root);

  return window.getSelection()!.toString();
}

test("a selection copies the written text of its references, also of one it cuts through", async () => {
  // It starts inside the file's name and ends in the reply.
  const { root, file, reply } = setup();
  const text = copied(root, [file, 3], [reply, 3]);
  expect(text).toContain("@src/app.ts:L2-L4 and pr://acme/app/64 now");
  expect(text.endsWith("the")).toBe(true);

  // Afterwards the names and the selection are as before.
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(file.textContent).toBe("app.ts:2-4");
  const selection = window.getSelection()!;
  expect([selection.anchorNode, selection.anchorOffset]).toEqual([file, 3]);
  expect([selection.focusNode, selection.focusOffset]).toEqual([reply, 3]);
});

test("a whole name copies its written text, and letters of it only themselves", () => {
  const { root, file } = setup();

  expect(copied(root, [file, 0], [file, 3])).toBe("app");
  expect(copied(root, [file, 0], [file, file.textContent!.length])).toBe("@src/app.ts:L2-L4");
});

test("a reference the selection only touches is left out", () => {
  const { root, file, pull } = setup();

  expect(copied(root, [file, file.textContent!.length], [pull, 0])).toBe(" and ");
});

test("copying twice in a row does not leave the written text in the page", async () => {
  const { root, file, end } = setup();
  copied(root, [file, 0], [end, 2]);
  fireEvent.copy(root);

  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(file.textContent).toBe("app.ts:2-4");
});
