// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { render, screen } from "@testing-library/react";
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
