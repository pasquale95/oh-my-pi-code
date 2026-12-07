// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { Pane } from "../../../../test/fixtures/pane";
import { useFocusRestoration } from "./use-focus-restoration";

/**
 * Runs the focus restoration a conversation view runs, inside its pane.
 *
 * @returns nothing
 */
function Restoration() {
  useFocusRestoration();

  return null;
}

/**
 * One pane with a field and the focus restoration its conversation view runs.
 *
 * @param props.name label of the pane
 * @param props.focused whether the host reports the pane as focused
 * @returns the pane
 */
function RestoringPane({ name, focused }: { name: string; focused: boolean }) {
  return (
    <Pane label={name} focused={focused}>
      <Restoration />
      <input aria-label={`Field ${name}`} />
    </Pane>
  );
}

/**
 * Renders two panes, visits both fields, then lets the page lose focus and get it back.
 *
 * @param focusedPane which pane the host reports as focused
 * @returns nothing
 */
function visitBothFieldsThenRefocusWindow(focusedPane: "a" | "b"): void {
  render(
    <>
      <RestoringPane name="A" focused={focusedPane === "a"} />
      <RestoringPane name="B" focused={focusedPane === "b"} />
    </>,
  );
  screen.getByLabelText("Field A").focus();
  screen.getByLabelText("Field B").focus();
  (document.activeElement as HTMLElement).blur();
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
}

describe("focus restoration in panes", () => {
  test("restores a control of the focused pane, not one the focused pane never held", () => {
    // Pane A is focused but the last control touched sits in pane B.
    visitBothFieldsThenRefocusWindow("a");

    // Pane A brings back its own control.
    expect(document.activeElement).toBe(screen.getByLabelText("Field A"));
  });

  test("only the focused pane restores when the window regains focus", () => {
    // Pane B is focused and both panes remember a control.
    visitBothFieldsThenRefocusWindow("b");

    // Pane A, registered first, does not claim the focus.
    expect(document.activeElement).toBe(screen.getByLabelText("Field B"));
  });

  test("a click that focuses the pane itself still lets its last control return", () => {
    // Use a field, then click pane text, which focuses the pane wrapper.
    render(<RestoringPane name="A" focused />);
    const field = screen.getByLabelText("Field A");
    field.focus();
    const pane = screen.getByTestId("A");
    pane.focus();

    // The webview regaining focus brings back the field.
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(document.activeElement).toBe(field);
  });
});
