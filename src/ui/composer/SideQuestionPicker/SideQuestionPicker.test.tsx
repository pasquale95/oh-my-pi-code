// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import type { BtwTopic, BtwTurn } from "../../../protocol/omp";
import { SideQuestionPicker } from "./SideQuestionPicker";

// happy-dom globals are registered via the preloader (see Composer.test.tsx).

function topic(id: string, patch: Partial<BtwTopic> = {}): BtwTopic {
  return {
    id,
    leafId: null,
    question: `question ${id}`,
    answer: "answer",
    status: "complete",
    createdAt: Date.now() - 60 * 1000,
    updatedAt: Date.now(),
    ...patch,
  };
}

function followUp(status: BtwTurn["status"]): BtwTurn {
  return { question: "more", answer: "", status, createdAt: 1, updatedAt: 2 };
}

function setup(topics: readonly BtwTopic[]) {
  const calls = { picked: [] as string[], closed: 0 };
  render(
    <SideQuestionPicker
      topics={topics}
      onPick={(id) => calls.picked.push(id)}
      onClose={() => {
        calls.closed += 1;
      }}
    />,
  );

  return calls;
}

const rows = () => screen.queryAllByRole("option");

describe("SideQuestionPicker", () => {
  test("lists topics in the given order with age, follow-ups and status", () => {
    // Three topics: a running follow-up, a failed one with two follow-ups, a plain one.
    setup([
      topic("a", { followUps: [followUp("running")] }),
      topic("b", { status: "error", followUps: [followUp("error"), followUp("error")] }),
      topic("c"),
    ]);

    // Rows keep the order they were given.
    expect(rows().map((row) => row.getAttribute("title"))).toEqual([
      "question a",
      "question b",
      "question c",
    ]);

    // Each row carries its status badge, count and age.
    expect(rows()[0]?.textContent).toContain("Running");
    expect(rows()[0]?.textContent).toContain("1 follow-up");
    expect(rows()[1]?.textContent).toContain("Failed");
    expect(rows()[1]?.textContent).toContain("2 follow-ups");
    expect(rows()[2]?.textContent).toContain("1 minute ago");
    expect(rows()[2]?.textContent).not.toContain("Running");
  });

  test("shows an empty state without topics and no focused listbox", () => {
    // Open the picker with nothing to list.
    setup([]);

    // It says so, lists nothing, and has no listbox to hold (and outline) focus.
    expect(screen.getByText("No side questions yet.")).toBeTruthy();
    expect(rows()).toEqual([]);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  test("a click picks the topic", () => {
    // Click the second row.
    const calls = setup([topic("a"), topic("b")]);
    fireEvent.click(rows()[1]!);

    // Its id is picked and the picker closes.
    expect(calls.picked).toEqual(["b"]);
    expect(calls.closed).toBe(1);
  });

  test("arrow keys move the selection and Enter picks it", () => {
    // Open with the first row selected and move down twice, then up once.
    const calls = setup([topic("a"), topic("b"), topic("c")]);
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(dialog, { key: "ArrowDown" });
    fireEvent.keyDown(dialog, { key: "ArrowDown" });
    fireEvent.keyDown(dialog, { key: "ArrowUp" });
    expect(rows()[1]?.getAttribute("aria-selected")).toBe("true");
    const listbox = screen.getByRole("listbox");
    expect(document.activeElement).toBe(listbox);
    expect(listbox.getAttribute("aria-activedescendant")).toBe(rows()[1]?.id ?? null);

    // Enter picks the selected topic.
    fireEvent.keyDown(dialog, { key: "Enter" });
    expect(calls.picked).toEqual(["b"]);
  });

  test("Escape closes without picking", () => {
    // Press Escape inside the picker.
    const calls = setup([topic("a")]);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    // It closes and picks nothing.
    expect(calls.closed).toBe(1);
    expect(calls.picked).toEqual([]);
  });
});
