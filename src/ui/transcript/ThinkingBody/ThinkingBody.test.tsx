// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { ThinkingBody } from "./ThinkingBody";

const TEXTS = ["A thought"];
const FOLDED = { expanded: false, onExpandedChange: () => undefined };

test.each([
  { name: "keeps the reader's place", scrolledBy: -40, expected: 60 },
  { name: "returns to the first line when nobody scrolled", scrolledBy: 0, expected: 0 },
])("a window that stops following $name", ({ scrolledBy, expected }) => {
  // A window that follows its newest line.
  const view = render(<ThinkingBody texts={TEXTS} isFollowing section="thinking" {...FOLDED} />);
  const viewport = view.container.querySelector<HTMLElement>(".omp-thinking-viewport")!;

  // 100 pixels are hidden, and a following window counts its offset back from the bottom.
  Object.defineProperties(viewport, {
    scrollHeight: { value: 200 },
    clientHeight: { value: 100 },
    scrollTop: { value: scrolledBy, writable: true },
  });
  fireEvent.scroll(viewport);

  // It stops following.
  view.rerender(<ThinkingBody texts={TEXTS} section="thinking" {...FOLDED} />);

  // The window shows the expected line.
  expect(viewport.scrollTop).toBe(expected);
});
