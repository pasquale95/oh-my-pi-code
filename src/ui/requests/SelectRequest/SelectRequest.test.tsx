// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "bun:test";
import { SelectRequest } from "./SelectRequest";

test("offers the literal choices under the request title", () => {
  // Render the host-provided choice list.
  render(
    <SelectRequest
      request={{ method: "select", requestId: "one", title: "Pick one", options: ["A", "B"] }}
      onSelect={() => {}}
      onCancel={() => {}}
    />,
  );

  // Both choices remain available by their exact names.
  expect(screen.getByRole("dialog", { name: "Pick one" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "A" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "B" })).toBeTruthy();
});

test("shows a long title below its first line and answers with the bare option", () => {
  // Render a warning whose first option has no description.
  const picked: string[] = [];
  render(
    <SelectRequest
      request={{
        method: "select",
        requestId: "one",
        title: "Enable it?\n\nThe model tried:\n    command: ls",
        options: ["Keep off", "Enable"],
        optionDetails: [{}, { description: "Saved for every session" }],
      }}
      onSelect={(value) => picked.push(value)}
      onCancel={() => {}}
    />,
  );

  // The explanation keeps its lines and describes the dialog.
  const dialog = screen.getByRole("dialog", { name: "Enable it?" });
  const detail = document.getElementById(dialog.getAttribute("aria-describedby")!);
  expect(detail?.textContent).toBe("The model tried:\n    command: ls");

  // The description belongs to its own option and stays out of the answer.
  expect(screen.getByRole("button", { name: "Keep off" })).toBeTruthy();
  fireEvent.click(screen.getByText("Saved for every session"));
  expect(picked).toEqual(["Enable"]);
});
