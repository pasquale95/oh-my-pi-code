// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import type { PendingApproval } from "../../../protocol/host-state";
import { ApprovalList } from "./ApprovalList";

function fakeStore() {
  const sentIntents: unknown[] = [];

  return { sentIntents, sendIntent: (intent: unknown) => sentIntents.push(intent) };
}

const BASH_APPROVAL: PendingApproval = {
  requestId: "req-1",
  title: "Allow tool: bash",
  options: ["Approve", "Deny"],
  toolCallId: "tc1",
};

describe("ApprovalList", () => {
  test("renders nothing when there are no pending approvals", () => {
    const store = fakeStore();
    render(<ApprovalList approvals={[]} store={store as never} />);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  test("clicking Open plan sends only an openFile intent for the plan", () => {
    // Arrange: a pending plan approval.
    const store = fakeStore();
    render(
      <ApprovalList
        approvals={[
          {
            requestId: "plan-1",
            title: 'Approve plan "Refactor" and start implementation?',
            options: ["Approve and execute", "Refine plan"],
            planFilePath: "/home/me/.omp/session/PLAN.md",
          },
        ]}
        store={store as never}
      />,
    );

    // Act: open the plan.
    fireEvent.click(screen.getByRole("button", { name: "Open plan" }));

    // Assert: the plan file opens and the approval gets no answer.
    expect(store.sentIntents).toEqual([
      { kind: "openFile", path: "/home/me/.omp/session/PLAN.md" },
    ]);
  });

  test("clicking Approve sends an answerApproval intent with the chosen label", () => {
    const store = fakeStore();
    render(<ApprovalList approvals={[BASH_APPROVAL]} store={store as never} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(store.sentIntents).toEqual([
      { kind: "answerApproval", requestId: "req-1", value: "Approve" },
    ]);
  });

  test("clicking Deny sends an answerApproval intent with Deny", () => {
    const store = fakeStore();
    render(<ApprovalList approvals={[BASH_APPROVAL]} store={store as never} />);
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(store.sentIntents).toEqual([
      { kind: "answerApproval", requestId: "req-1", value: "Deny" },
    ]);
  });

  test("a double click sends one answer", () => {
    const store = fakeStore();
    render(<ApprovalList approvals={[BASH_APPROVAL]} store={store as never} />);
    const approve = screen.getByRole("button", { name: "Approve" });
    fireEvent.click(approve);
    fireEvent.click(approve);
    expect(store.sentIntents).toHaveLength(1);
  });

  test("renders one button per offered option and sends the clicked label", () => {
    const store = fakeStore();
    const options = ["Always Approve", "Approve Once", "Deny"];
    render(<ApprovalList approvals={[{ ...BASH_APPROVAL, options }]} store={store as never} />);
    const choices = screen.getAllByRole("button").filter((button) => button.title !== "Cancel");
    expect(choices.map((button) => button.textContent)).toEqual(options);
    fireEvent.click(screen.getByRole("button", { name: "Always Approve" }));
    expect(store.sentIntents).toEqual([
      { kind: "answerApproval", requestId: "req-1", value: "Always Approve" },
    ]);
  });

  test("renders several open approvals independently, each answerable on its own", () => {
    const store = fakeStore();
    const second: PendingApproval = {
      requestId: "req-2",
      title: "Allow tool: write",
      options: ["Approve", "Deny"],
      toolCallId: "tc2",
    };
    render(<ApprovalList approvals={[BASH_APPROVAL, second]} store={store as never} />);

    const approveButtons = screen.getAllByRole("button", { name: "Approve" });
    expect(approveButtons).toHaveLength(2);

    fireEvent.click(approveButtons[1]!);
    expect(store.sentIntents).toEqual([
      { kind: "answerApproval", requestId: "req-2", value: "Approve" },
    ]);
  });

  test("renders an unattached approval (no toolCallId) without throwing", () => {
    const store = fakeStore();
    const unattached: PendingApproval = {
      requestId: "req-1",
      title: "Allow tool: bash",
      options: ["Approve", "Deny"],
    };
    render(<ApprovalList approvals={[unattached]} store={store as never} />);
    expect(screen.getByText("Allow tool: bash")).toBeTruthy();
  });
});
