// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { render } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { useDeferredValue } from "react";
import { MarkdownBlock } from "./MarkdownBlock";

const FENCE = "```ts\nconst a = 1;\n```";

/**
 * Stands in for any component that renders after the block and blurs the page in the same pass.
 *
 * @param props.text the text the block renders; the blur happens once it differs from the fence alone
 * @returns nothing; it only has a side effect while rendering
 */
function BlurWhileRendering({ text }: { text: string }): null {
  // Defer like the block does so both render in the same background pass, the blur after the block.
  const deferred = useDeferredValue(text);
  if (deferred !== FENCE) {
    (document.activeElement as HTMLElement | null)?.blur();
  }

  return null;
}

describe("MarkdownBlock", () => {
  test("keeps keyboard focus on the Copy code button when streamed prose replaces the HTML", () => {
    // Arrange: a fenced block whose Copy code button has keyboard focus.
    const { container, rerender } = render(<MarkdownBlock text={FENCE} />);
    const before = container.querySelector("button");
    before?.focus();
    expect(document.activeElement).toBe(before);

    // Act: prose arrives after the block, so the whole HTML is replaced.
    rerender(<MarkdownBlock text={`${FENCE}\n\nmore text`} />);

    // Assert: the button is a new element and holds focus.
    const after = container.querySelector("button");
    expect(after).not.toBe(before);
    expect(after?.getAttribute("aria-label")).toBe("Copy code");
    expect(document.activeElement).toBe(after);
  });

  test("leaves focus alone when the user has moved it outside the block", () => {
    // Arrange: focus moves from the Copy code button to a control outside the block.
    const { container, rerender } = render(
      <>
        <MarkdownBlock text={FENCE} />
        <input aria-label="outside" />
      </>,
    );
    container.querySelector("button")?.focus();
    const outside = container.querySelector("input");
    outside?.focus();

    // Act: another update replaces the block's HTML.
    rerender(
      <>
        <MarkdownBlock text={`${FENCE}\n\nmore text`} />
        <input aria-label="outside" />
      </>,
    );

    // Assert: focus stays where the user put it.
    expect(document.activeElement).toBe(outside);
  });

  test("does not pull focus back when the user blurs while the update is still rendering", () => {
    // Arrange: the Copy code button has focus.
    const { container, rerender } = render(
      <>
        <MarkdownBlock text={FENCE} />
        <BlurWhileRendering text={FENCE} />
      </>,
    );
    container.querySelector("button")?.focus();

    // Act: the user blurs to the page after the block rendered and before React commits.
    rerender(
      <>
        <MarkdownBlock text={`${FENCE}\n\nmore text`} />
        <BlurWhileRendering text={`${FENCE}\n\nmore text`} />
      </>,
    );

    // Assert: focus stays on the page body.
    expect(document.activeElement).toBe(document.body);
  });
});
