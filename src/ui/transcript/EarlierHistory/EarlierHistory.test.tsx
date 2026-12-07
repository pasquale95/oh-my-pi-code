// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { EarlierHistory } from "./EarlierHistory";

describe("EarlierHistory", () => {
  test.each([
    {
      count: 1,
      expanded: false,
      text: "1 earlier message hidden",
      action: "Show earlier messages",
    },
    {
      count: 42,
      expanded: false,
      text: "42 earlier messages hidden",
      action: "Show earlier messages",
    },
    {
      count: 42,
      expanded: true,
      text: "Showing 42 earlier messages",
      action: "Hide earlier messages",
    },
  ])("describes $count messages, expanded=$expanded", ({ count, expanded, text, action }) => {
    const view = render(
      <EarlierHistory count={count} expanded={expanded} disabled={false} onToggle={() => {}} />,
    );

    expect(view.container.textContent).toContain(text);
    const button = view.getByRole("button", { name: action });
    expect(button.getAttribute("aria-expanded")).toBe(String(expanded));
  });

  test("asks to toggle on click, and stays inert while the transcript cannot be rebuilt", () => {
    let toggles = 0;
    const view = render(
      <EarlierHistory count={3} expanded={false} disabled={false} onToggle={() => toggles++} />,
    );
    fireEvent.click(view.getByRole("button"));
    expect(toggles).toBe(1);

    view.rerender(
      <EarlierHistory count={3} expanded={false} disabled onToggle={() => toggles++} />,
    );
    fireEvent.click(view.getByRole("button"));
    expect(toggles).toBe(1);
    expect((view.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
  });
});
