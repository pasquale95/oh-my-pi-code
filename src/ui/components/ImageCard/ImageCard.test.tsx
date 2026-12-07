// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { ImageCard } from "./ImageCard";

describe("ImageCard", () => {
  test("opens from the keyboard and restores focus when the dialog is cancelled", () => {
    render(
      <ImageCard
        image={{ type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" }}
        label="Test image"
      />,
    );
    const trigger = screen.getByRole("button", { name: "View Test image" });

    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Enter" });
    const dialog = screen.getByRole("dialog", { name: "Test image" });
    fireEvent(dialog, new Event("cancel", { bubbles: false, cancelable: true }));

    expect(screen.queryByRole("dialog", { name: "Test image" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test("shows an unavailable placeholder and cannot open a failed image", () => {
    const view = render(
      <ImageCard
        image={{ type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" }}
        label="Unavailable image"
      />,
    );

    fireEvent.error(view.container.querySelector("img")!);

    expect(screen.getByText("Image unavailable")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "View Unavailable image" })).toBeNull();

    // A replacement image must not inherit the old image's failed-load state.
    view.rerender(
      <ImageCard
        image={{ type: "image", mimeType: "image/png", data: "AA==" }}
        label="Replacement image"
      />,
    );
    expect(screen.getByRole("button", { name: "View Replacement image" })).toBeTruthy();
  });
});
