// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { expect, spyOn, test } from "bun:test";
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
      onCancel={() => {}}
      onOpenFile={() => {}}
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
      onCancel={() => {}}
      onOpenFile={() => {}}
    />,
  );

  // The complete command is displayed literally and separate from policy details.
  expect(container.querySelector("pre code")?.textContent).toBe(command);
  expect(screen.getByText("Reason: explicit policy")).toBeTruthy();
  expect(container.querySelector("script")).toBeNull();
});

test("the close button and Escape dismiss the approval once, without picking an option", () => {
  // A permission prompt that offers only a grant still has a way out.
  for (const dismiss of [
    () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })),
    () => fireEvent.keyDown(screen.getByRole("button", { name: "Allow" }), { key: "Escape" }),
  ]) {
    const answers: string[] = [];
    let cancels = 0;
    const { unmount } = render(
      <ApprovalCard
        approval={{ requestId: "req-2", title: "Allow plugin", options: ["Allow"] }}
        onAnswer={(value) => answers.push(value)}
        onCancel={() => cancels++}
        onOpenFile={() => {}}
      />,
    );

    dismiss();
    dismiss();

    // One dismissal is sent, no option is picked, and every button locks.
    expect(cancels).toBe(1);
    expect(answers).toEqual([]);
    expect((screen.getByRole("button", { name: "Allow" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    unmount();
  }
});

test("a plan approval opens its plan file without answering; other approvals have no such button", () => {
  // Arrange: a plan approval that records what it opens and answers.
  const opened: string[] = [];
  const answers: string[] = [];
  let cancels = 0;
  const { rerender } = render(
    <ApprovalCard
      approval={{
        requestId: "plan-1",
        title: 'Approve plan "Refactor" and start implementation?\n\n# Refactor',
        options: ["Approve and execute", "Refine plan"],
        planFilePath: "/home/me/.omp/session/PLAN.md",
      }}
      onAnswer={(value) => answers.push(value)}
      onCancel={() => cancels++}
      onOpenFile={(path) => opened.push(path)}
    />,
  );

  // Act: open the plan.
  fireEvent.click(screen.getByRole("button", { name: "Open plan" }));

  // Assert: the plan opens, no answer is sent, and approving is still the highlighted choice.
  expect(opened).toEqual(["/home/me/.omp/session/PLAN.md"]);
  expect(answers).toEqual([]);
  expect(cancels).toBe(0);
  const approve = screen.getByRole("button", { name: "Approve and execute" }) as HTMLButtonElement;
  expect(approve.disabled).toBe(false);
  expect(approve.className).toBe("omp-primary-button");

  // A tool approval carries no plan.
  rerender(
    <ApprovalCard
      approval={approval}
      onAnswer={() => {}}
      onCancel={() => {}}
      onOpenFile={(path) => opened.push(path)}
    />,
  );
  expect(screen.queryByRole("button", { name: "Open plan" })).toBeNull();
});

test("wrapped commands expand without answering or reordering custom choices", () => {
  // The test DOM has no layout. Simulate a single line wrapping across five rows.
  const height = spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(100);
  const style = document.createElement("style");
  style.textContent = ".omp-approval-command { line-height: 20px }";
  document.head.append(style);
  try {
    const answers: string[] = [];
    const options = ["Skip", "Continue", "Ask later"];
    const command = "printf " + "x".repeat(150);
    const { container } = render(
      <ApprovalCard
        approval={{
          ...approval,
          title: `Allow tool: bash\nReview the output\nCommand: ${command}`,
          options,
        }}
        onAnswer={(value) => answers.push(value)}
        onCancel={() => answers.push("cancel")}
        onOpenFile={() => {}}
      />,
    );
    const toggle = screen.getByRole("button", { name: "Expand" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Collapse" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(container.querySelector("pre code")?.textContent).toBe(command);
    fireEvent.click(toggle);
    expect(answers).toEqual([]);
    expect(
      Array.from(
        container.querySelectorAll(".omp-approval-actions button"),
        (button) => button.textContent,
      ),
    ).toEqual(options);
    fireEvent.click(screen.getByText("Ask later"));
    expect(answers).toEqual(["Ask later"]);
  } finally {
    height.mockRestore();
    style.remove();
  }
});

test("short command text and unrecognized titles stay fully visible", () => {
  const props = { onAnswer: () => {}, onCancel: () => {}, onOpenFile: () => {} };
  const { rerender, container } = render(
    <ApprovalCard {...props} approval={{ ...approval, title: "Allow tool: bash\nCommand: pwd" }} />,
  );
  expect(screen.queryByRole("button", { name: "Expand" })).toBeNull();
  expect(container.querySelector("pre code")?.textContent).toBe("pwd");
  rerender(
    <ApprovalCard
      {...props}
      approval={{ ...approval, title: "Choose a destination\nCommand: sample text" }}
    />,
  );
  expect(container.querySelector("pre")).toBeNull();
  expect(screen.getByText("Command: sample text")).toBeTruthy();
});
