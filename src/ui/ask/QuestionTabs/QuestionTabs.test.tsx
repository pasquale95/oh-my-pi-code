// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "bun:test";
import { QuestionTabs } from "./QuestionTabs";

const questions = [{ id: "0" }, { id: "1" }, { id: "2" }];

test("moves focus to the wrapped previous tab when ArrowLeft is pressed", () => {
  const activated: number[] = [];

  // Arrange an active first tab with its complete tab list.
  render(
    <QuestionTabs
      idPrefix="ask-1"
      questions={questions}
      active={0}
      isAnswered={() => false}
      onActivate={(index) => activated.push(index)}
    />,
  );

  // Act by navigating back from the first tab.
  fireEvent.keyDown(screen.getByRole("tab", { name: "Question 1" }), { key: "ArrowLeft" });

  // Assert that the component activates and focuses the wrapped tab.
  expect(activated).toEqual([2]);
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Question 3" }));
});
