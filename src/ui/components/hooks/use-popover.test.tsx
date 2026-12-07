// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { Pane } from "../../../../test/fixtures/pane";
import { usePopover } from "./use-popover";

/**
 * A minimal popover that counts the times it is asked to close.
 *
 * @param props.name label shared by the popover and its outside button
 * @param props.onClose called when the popover dismisses itself
 * @returns the popover and a control outside it
 */
function Popover({ name, onClose }: { name: string; onClose: () => void }) {
  const { ref } = usePopover<HTMLDivElement>(onClose);

  return (
    <>
      <div ref={ref} tabIndex={-1}>
        <button type="button">{`Inside ${name}`}</button>
      </div>
      <button type="button">{`Outside ${name}`}</button>
    </>
  );
}

/**
 * Renders a popover in each of two panes.
 *
 * @param focusedPane which pane the host reports as focused
 * @returns how often each popover asked to close
 */
function renderTwoPanes(focusedPane: "a" | "b") {
  const closes = { a: 0, b: 0 };
  render(
    <>
      <Pane label="a" focused={focusedPane === "a"}>
        <Popover name="A" onClose={() => (closes.a += 1)} />
      </Pane>
      <Pane label="b" focused={focusedPane === "b"}>
        <Popover name="B" onClose={() => (closes.b += 1)} />
      </Pane>
    </>,
  );

  return closes;
}

describe("popover in panes", () => {
  test("a press or focus in another pane leaves the popover open", () => {
    // Interact with the other pane.
    const closes = renderTwoPanes("a");
    fireEvent.pointerDown(screen.getByText("Inside B"));
    fireEvent.focusIn(screen.getByText("Inside B"));

    // Neither popover reacts to the other pane's events.
    expect(closes).toEqual({ a: 0, b: 0 });
  });

  test("a press on another pane's margin leaves this pane's popover open", () => {
    // Pane wrappers include loading content and margins outside the conversation root.
    const closes = renderTwoPanes("a");
    fireEvent.pointerDown(screen.getByTestId("b"));

    // Only the pane receiving the press dismisses its own popover.
    expect(closes).toEqual({ a: 0, b: 1 });
  });

  test("a press outside the popover in its own pane dismisses it, whichever pane the host focuses", () => {
    // Press outside pane A's popover while the host still reports pane B as focused.
    const closes = renderTwoPanes("b");
    fireEvent.pointerDown(screen.getByText("Outside A"));

    // Only pane A's popover closes.
    expect(closes).toEqual({ a: 1, b: 0 });
  });

  test("a press on the page dismisses only the focused pane's popover", () => {
    // Press on the page, outside every pane.
    const closes = renderTwoPanes("a");
    fireEvent.pointerDown(document.body);

    // Only the focused pane's popover closes.
    expect(closes).toEqual({ a: 1, b: 0 });
  });
});

describe("popover trigger", () => {
  test.each([
    ["a toggle button leaves the press to its own toggle", true, 0],
    ["any other control, such as the composer, dismisses the popover", false, 1],
  ])("pressing the control that opened it: %s", (_label, isToggle, expectedCloses) => {
    // The control has focus when the popover opens, so the popover takes it as its trigger.
    const trigger = document.createElement("textarea");
    if (isToggle) {
      trigger.setAttribute("aria-haspopup", "dialog");
    }
    document.body.append(trigger);
    trigger.focus();
    let closes = 0;
    render(<Popover name="A" onClose={() => (closes += 1)} />);

    fireEvent.pointerDown(trigger);
    expect(closes).toBe(expectedCloses);
    trigger.remove();
  });
});
