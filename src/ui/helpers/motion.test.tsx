// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, render, screen, waitFor } from "@testing-library/react";
import { expect, test } from "bun:test";
import { Activity } from "react";
import { slideOutRef, slideView } from "./motion";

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

test("only a popup that closes together with its conversation makes no copy of its own", async () => {
  // The conversation changes while the popup is open; its still copy already shows the popup.
  const { restore } = viewInPane();
  const { rerender } = render(<Popup isOpen />);
  const place = screen.getByTestId("place");
  await act(async () => {
    slideView(place, "open");
    rerender(<Popup isOpen={false} />);
  });
  expect(place.children).toHaveLength(0);

  // A popup opened and closed in the new view slides as usual, also while the view still moves.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve));
    rerender(<Popup isOpen />);
  });
  await act(async () => rerender(<Popup isOpen={false} />));
  expect(place.querySelector("[data-closing]")).not.toBeNull();
  restore();
});

/**
 * Puts a view in a pane and records its motions, because the test page has no animations.
 *
 * @returns the pane, the view, the start and end of each motion, and a cleanup for the page
 */
function viewInPane() {
  // The view holds a choice, like the questions omp asks.
  const pane = document.createElement("div");
  pane.innerHTML = `<div><input type="radio" name="choice" checked></div>`;
  const view = pane.firstElementChild as HTMLElement;
  const motions: unknown[] = [];
  Object.assign(HTMLElement.prototype, {
    getAnimations: () => [],
    animate(this: HTMLElement, frames: { translate: string }[]) {
      motions.push([this === view ? "view" : "copy", ...frames.map((frame) => frame.translate)]);
    },
  });
  document.body.append(pane);
  const restore = () => {
    pane.remove();
    Reflect.deleteProperty(HTMLElement.prototype, "getAnimations");
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
  };

  return { pane, view, motions, restore };
}

test("a deeper view slides in over a still copy, and going back slides the copy out", async () => {
  // Open a subagent: the copy stays in place under the view.
  const { pane, view, motions, restore } = viewInPane();
  slideView(view, "open");
  const copy = pane.lastElementChild as HTMLElement;
  expect(motions).toEqual([
    ["view", "100% 0", "0 0"],
    ["copy", "0 0", "0 0"],
  ]);

  // Nobody can reach the copy, and its radio button does not take the real one's selection.
  expect(copy.inert).toBe(true);
  expect(copy.getAttribute("aria-hidden")).toBe("true");
  expect(view.querySelector("input")?.checked).toBe(true);

  // Going back moves only the copy, and nothing is left behind.
  motions.length = 0;
  slideView(view, "back");
  expect(motions).toEqual([["copy", "0 0", "100% 0"]]);
  await waitFor(() => expect([...pane.children]).toEqual([view]));
  restore();
});

test("a slide that is interrupted goes on from where the views are", () => {
  // The view is still on its way in when the user goes back.
  const { pane, view, motions, restore } = viewInPane();
  slideView(view, "open");
  view.style.translate = "40% 0";
  motions.length = 0;
  slideView(view, "back");
  expect(motions).toEqual([["copy", "40% 0", "100% 0"]]);

  // The user opens the subagent again while that view is on its way out.
  view.style.translate = "";
  pane.querySelector<HTMLElement>("[data-leaving]")!.style.translate = "70% 0";
  motions.length = 0;
  slideView(view, "open");
  expect(motions).toEqual([
    ["view", "70% 0", "0 0"],
    ["copy", "0 0", "0 0"],
  ]);
  restore();
});

test("opening after two quick backs leaves no older view on top", () => {
  // Two levels are on their way out, the one left last behind the other.
  const { pane, view, motions, restore } = viewInPane();
  const leaving = () => [...pane.querySelectorAll<HTMLElement>("[data-leaving]")];
  slideView(view, "back");
  leaving()[0]!.style.translate = "60% 0";
  slideView(view, "back");
  leaving()[0]!.style.translate = "10% 0";
  expect(leaving().map((copy) => copy.style.translate)).toEqual(["10% 0", "60% 0"]);

  // The new view starts from the one left last, and both copies go.
  motions.length = 0;
  slideView(view, "open");
  expect(motions[0]).toEqual(["view", "10% 0", "0 0"]);
  expect(leaving()).toEqual([]);
  restore();
});

test("the copy of a long conversation keeps its scroll and only the turns in sight", () => {
  // Three turns of 100px in a view of 100px, scrolled to the second one.
  const { pane, view, restore } = viewInPane();
  view.innerHTML = `<div class="scroller"><div class="omp-transcript-content">
    <div class="omp-turn">First</div><div class="omp-turn">Second</div><div class="omp-turn">Third</div>
  </div></div>`;
  view.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
  view.querySelectorAll(".omp-turn").forEach((turn, index) => {
    turn.getBoundingClientRect = () => new DOMRect(0, (index - 1) * 110, 100, 100);
  });
  view.querySelector(".scroller")!.scrollTop = 110;
  slideView(view, "open");

  // The turns out of sight are empty boxes of the same height, so the scroll position still fits.
  const copy = pane.lastElementChild!;
  const turns = [...copy.querySelectorAll<HTMLElement>(".omp-turn")];
  expect(turns.map((turn) => [turn.textContent, turn.style.height])).toEqual([
    ["", "100px"],
    ["Second", ""],
    ["", "100px"],
  ]);
  expect(copy.querySelector(".scroller")?.scrollTop).toBe(110);
  restore();
});

test("under reduced motion another view shows without a copy", () => {
  // The system asks for reduced motion.
  const { pane, view, motions, restore } = viewInPane();
  const { matchMedia } = window;
  window.matchMedia = (() => ({ matches: true })) as never;
  try {
    slideView(view, "open");
    expect(pane.children).toHaveLength(1);
    expect(motions).toEqual([]);
  } finally {
    window.matchMedia = matchMedia;
    restore();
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
