// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { render, screen } from "@testing-library/react";
import { expect, test } from "bun:test";
import type { RpcSessionState } from "../../../protocol/omp";
import { TodoCard } from "./TodoCard";

const phases: RpcSessionState["todoPhases"] = [
  {
    name: "Build",
    tasks: [
      { content: "Inspect source", status: "completed" },
      { content: "Implement change", status: "in_progress" },
    ],
  },
];

test("renders a call-specific phase total", () => {
  // Each historical Todo result supplies its own status snapshot.
  const view = render(<TodoCard phases={phases} />);

  // Closed work and task state remain visible in the card.
  expect(view.container.querySelector("details")?.open).toBe(true);
  expect(screen.getByText("1/2")).toBeTruthy();
  expect(screen.getByLabelText("Completed: Inspect source")).toBeTruthy();
  expect(screen.getByLabelText("In progress: Implement change")).toBeTruthy();
});

test("reports an empty Todo snapshot without rendering empty phases", () => {
  // Empty phases carry no checklist rows.
  render(<TodoCard phases={[{ name: "Build", tasks: [] }]} />);

  // The card states the empty result rather than showing a blank disclosure.
  expect(screen.getByText("No tasks.")).toBeTruthy();
  expect(screen.queryByText("Build")).toBeNull();
});
