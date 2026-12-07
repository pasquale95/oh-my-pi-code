// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { useState } from "react";
import { CompletionPaletteGroup } from "./CompletionPaletteGroup";

function CollapsibleGroup() {
  const [isCollapsed, setIsCollapsed] = useState(true);

  return (
    <CompletionPaletteGroup
      label="Commands"
      icon={<span aria-hidden="true">⌘</span>}
      isCollapsed={isCollapsed}
      onToggle={() => setIsCollapsed((collapsed) => !collapsed)}
    >
      <div>Build project</div>
      <div>Deploy project</div>
    </CompletionPaletteGroup>
  );
}

describe("CompletionPaletteGroup", () => {
  test("shows its options and expanded state when its parent expands it", () => {
    // Arrange a collapsed group controlled by a React state parent.
    render(<CollapsibleGroup />);
    const toggle = screen.getByRole("button", { name: "Commands" });

    // Assert that collapsed groups omit their options and report their state.
    expect(screen.queryByText("Build project")).toBeNull();
    expect(screen.queryByText("Deploy project")).toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    // Act by expanding the group through its public control.
    fireEvent.click(toggle);

    // Assert that its options become available and the control reports the state.
    expect(screen.getByText("Build project")).toBeTruthy();
    expect(screen.getByText("Deploy project")).toBeTruthy();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });
});
