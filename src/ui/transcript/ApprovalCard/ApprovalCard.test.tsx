// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { render, screen } from "@testing-library/react";
import { expect, test } from "bun:test";
import type { PendingApproval } from "../../../protocol/host-state";
import { ApprovalCard } from "./ApprovalCard";

const approval: PendingApproval = {
  requestId: "req-1",
  title: "Allow tool: bash",
  options: ["Approve", "Deny"],
};

test("renders the title and details without interpreting them as markup", () => {
  // Supply an approval with additional details.
  render(
    <ApprovalCard
      approval={{
        ...approval,
        title: "Allow tool: bash\nReason: writes outside the workspace\nrm -rf /tmp/x",
      }}
      onAnswer={() => {}}
    />,
  );

  // The heading and detail lines remain visible.
  expect(screen.getByRole("alertdialog", { name: "Allow tool: bash" })).toBeTruthy();
  expect(screen.getByText("Reason: writes outside the workspace")).toBeTruthy();
  expect(screen.getByText("rm -rf /tmp/x")).toBeTruthy();
});

test("keeps multiline bash commands together as literal text", () => {
  // The command includes text that must not become markup or a detail.
  const command = "printf '<script>literal</script>'\nReason: this is command text";
  const { container } = render(
    <ApprovalCard
      approval={{
        ...approval,
        title: `Allow tool: bash\nReason: explicit policy\nCommand: ${command}`,
      }}
      onAnswer={() => {}}
    />,
  );

  // The complete command is displayed literally and separate from policy details.
  expect(container.querySelector("pre code")?.textContent).toBe(command);
  expect(screen.getByText("Reason: explicit policy")).toBeTruthy();
  expect(container.querySelector("script")).toBeNull();
});
