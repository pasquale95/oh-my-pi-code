// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { useRef } from "react";
import { Pane } from "../../../../test/fixtures/pane";
import { useRequestFocus } from "./use-request-focus";

/**
 * A request card with one answer control.
 *
 * @param props.name label of the pane the card sits in
 * @returns the card
 */
function Card({ name }: { name: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useRequestFocus(ref, "button");

  return (
    <div ref={ref}>
      <button type="button">{`Answer ${name}`}</button>
    </div>
  );
}

/**
 * One pane with a composer and, optionally, a request card.
 *
 * @param props.name label of the pane
 * @param props.focused whether the host reports the pane as focused
 * @param props.card whether the pane shows a request
 * @returns the pane
 */
function RequestPane({ name, focused, card }: { name: string; focused: boolean; card: boolean }) {
  return (
    <Pane label={name} focused={focused}>
      <textarea className="omp-composer-input" aria-label={`Composer ${name}`} />
      {card ? <Card name={name} /> : null}
    </Pane>
  );
}

describe("request focus in panes", () => {
  test("a request in the focused pane takes focus", () => {
    // Show a request in the focused pane.
    render(
      <>
        <RequestPane name="A" focused card />
        <RequestPane name="B" focused={false} card={false} />
      </>,
    );

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Answer A" }));
  });

  test("a request in another pane does not take focus from the pane in use", () => {
    // Type in pane B, then let pane A receive a request.
    const { rerender } = render(
      <>
        <RequestPane name="A" focused={false} card={false} />
        <RequestPane name="B" focused card={false} />
      </>,
    );
    screen.getByLabelText("Composer B").focus();
    rerender(
      <>
        <RequestPane name="A" focused={false} card />
        <RequestPane name="B" focused card={false} />
      </>,
    );

    // Focus stays where the user is.
    expect(document.activeElement).toBe(screen.getByLabelText("Composer B"));
  });

  test("answering a request returns focus to its own pane's composer", () => {
    // Pane A's request holds focus while pane B also has a composer.
    const { rerender } = render(
      <>
        <RequestPane name="A" focused card />
        <RequestPane name="B" focused={false} card={false} />
      </>,
    );
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Answer A" }));

    // The request goes away.
    rerender(
      <>
        <RequestPane name="A" focused card={false} />
        <RequestPane name="B" focused={false} card={false} />
      </>,
    );

    expect(document.activeElement).toBe(screen.getByLabelText("Composer A"));
  });
});
