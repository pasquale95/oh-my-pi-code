// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { applicableTips } from "../helpers/tips";
import { TipCarousel } from "./TipCarousel";

/** A store that records the intents it receives and has no container support. */
function fakeStore() {
  const intents: unknown[] = [];
  const store = {
    sendIntent: (intent: unknown) => intents.push(intent),
    subscribe: () => () => {},
    getSnapshot: () => undefined,
  };

  return { store, intents };
}

test("the arrows wrap around the tips and the close button asks the host to dismiss", () => {
  const { store, intents } = fakeStore();
  const view = render(<TipCarousel store={store as never} />);
  const total = applicableTips({ isVisible: false, isEnabled: false }).length;

  // Stepping back and forward returns to the same tip.
  const current = () => view.container.querySelector(".omp-tip-text[data-active]")?.textContent;
  const first = current();
  fireEvent.click(view.getByLabelText("Previous tip"));
  expect(current()).not.toBe(first);
  fireEvent.click(view.getByLabelText("Next tip"));
  expect(current()).toBe(first);

  // A full lap of next clicks lands on the starting tip.
  for (let i = 0; i < total; i++) {
    fireEvent.click(view.getByLabelText("Next tip"));
  }
  expect(current()).toBe(first);

  fireEvent.click(view.getByLabelText("Hide tips"));
  expect(intents).toEqual([{ kind: "dismissTips" }]);
});
