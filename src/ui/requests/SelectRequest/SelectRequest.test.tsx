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

  // The explanation keeps its lines, describes the dialog and can scroll from the keyboard.
  const dialog = screen.getByRole("dialog", { name: "Enable it?" });
  const detail = document.getElementById(dialog.getAttribute("aria-describedby")!);
  expect(detail?.textContent).toBe("The model tried:\n    command: ls");
  expect(detail?.tabIndex).toBe(0);

  // The description belongs to its own option, stays out of its accessible name and out of the answer.
  expect(screen.getByRole("button", { name: "Keep off" })).toBeTruthy();
  const enableButton = screen.getByRole("button", { name: "Enable" });
  const enableDescription = document.getElementById(enableButton.getAttribute("aria-describedby")!);
  expect(enableDescription?.textContent).toBe("Saved for every session");
  fireEvent.click(screen.getByText("Saved for every session"));
  expect(picked).toEqual(["Enable"]);
});

test("handles CRLF titles and ignores whitespace-only trailing lines", () => {
  // Render a CRLF title and verify the blank separator line is stripped.
  const { rerender } = render(
    <SelectRequest
      request={{
        method: "select",
        requestId: "crlf",
        title: "Enable it?\r\n\r\nFirst line\r\nSecond line",
        options: ["Keep off"],
      }}
      onSelect={() => {}}
      onCancel={() => {}}
    />,
  );
  const dialog = screen.getByRole("dialog", { name: "Enable it?" });
  const detail = document.getElementById(dialog.getAttribute("aria-describedby")!);
  expect(detail?.textContent).toBe("First line\nSecond line");

  // Whitespace-only extra lines produce no detail block.
  rerender(
    <SelectRequest
      request={{
        method: "select",
        requestId: "blank",
        title: "Pick one\n   \n",
        options: ["A"],
      }}
      onSelect={() => {}}
      onCancel={() => {}}
    />,
  );
  expect(screen.getByRole("dialog", { name: "Pick one" }).getAttribute("aria-describedby")).toBe(
    null,
  );
});
