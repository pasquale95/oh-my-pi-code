// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, render, screen, waitFor } from "@testing-library/react";
import { expect, test } from "bun:test";
import { Activity } from "react";
import { slideOutRef } from "./motion";

/**
 * A popup with a scrolled list, shown while open.
 *
 * @param isOpen whether the popup is mounted
 * @returns the popup's place
 */
function Popup({ isOpen }: { isOpen: boolean }) {
  return (
    <div data-testid="place">
      {isOpen ? (
        <div ref={slideOutRef} role="dialog">
          <ul>
            <li>Row</li>
          </ul>
        </div>
      ) : null}
    </div>
  );
}

test("a closed popup leaves a still copy that nobody can reach until it has slid out", async () => {
  // The popup's list is scrolled when it closes.
  const { rerender } = render(<Popup isOpen />);
  screen.getByRole("list").scrollTop = 40;
  await act(async () => rerender(<Popup isOpen={false} />));

  // The copy looks the same but takes no part in the page.
  const copy = screen.getByTestId("place").firstElementChild as HTMLElement;
  expect(copy.dataset.closing).toBe("");
  expect(copy.querySelector("ul")?.scrollTop).toBe(40);
  expect(copy.inert).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();

  // It goes away by itself, and reopening meanwhile shows one real popup.
  rerender(<Popup isOpen />);
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  await waitFor(() => expect(screen.getByTestId("place").children).toHaveLength(1));
  expect(screen.getByRole("dialog")).toBeTruthy();
});

test("a popup that opens as another one closes lies on top of the closing one", async () => {
  // Both popups open in the same place, one after the other.
  const place = (name: string) => (
    <div data-testid="place">
      <div key={name} ref={slideOutRef} role="dialog" aria-label={name} />
    </div>
  );
  const { rerender } = render(place("Model"));
  await act(async () => rerender(place("Modes")));

  // Later elements are drawn over earlier ones.
  const [closing, open] = [...screen.getByTestId("place").children] as HTMLElement[];
  expect(closing?.dataset.closing).toBe("");
  expect(open?.getAttribute("aria-label")).toBe("Modes");
});

test("closing the whole pane makes no copy of its popup", async () => {
  // The popup is open when the pane around it goes away.
  const { unmount } = render(<Popup isOpen />);
  const place = screen.getByTestId("place");
  await act(async () => unmount());

  expect(place.querySelector("[data-closing]")).toBeNull();
});

test("hiding the tab of an open popup makes no copy of it", async () => {
  // The popup is open when its tab is hidden and shown again.
  const tab = (mode: "visible" | "hidden") => (
    <Activity mode={mode}>
      <Popup isOpen />
    </Activity>
  );
  const { rerender } = render(tab("visible"));

  for (const mode of ["hidden", "visible"] as const) {
    await act(async () => rerender(tab(mode)));
    expect(screen.getByTestId("place").children).toHaveLength(1);
  }
});

test("under reduced motion a closed popup leaves at once", async () => {
  // The system asks for reduced motion.
  const { matchMedia } = window;
  window.matchMedia = (() => ({ matches: true })) as never;
  try {
    const { rerender } = render(<Popup isOpen />);
    await act(async () => rerender(<Popup isOpen={false} />));

    expect(screen.getByTestId("place").children).toHaveLength(0);
  } finally {
    window.matchMedia = matchMedia;
  }
});
