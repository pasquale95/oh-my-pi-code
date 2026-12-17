// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { ApprovalRouter, type SelectUiRequest } from "./approval-router";

function approvalRequest(title: string, ids: Partial<SelectUiRequest> = {}): SelectUiRequest {
  return { id: "req-1", title, options: ["Approve", "Deny"], approval: true, ...ids };
}

describe("ApprovalRouter.attach", () => {
  test("attaches to the tool call omp names", () => {
    const attachment = new ApprovalRouter().attach(
      approvalRequest("Allow tool: bash\nCommand: ls", { toolCallId: "tc1" }),
    );
    expect(attachment).toEqual({ requestId: "req-1", toolCallId: "tc1", toolName: "bash" });
  });

  test("a call made from eval shows on the enclosing eval call", () => {
    const attachment = new ApprovalRouter().attach(
      approvalRequest("Allow tool: bash", { toolCallId: "inner", parentToolCallId: "eval-1" }),
    );
    expect(attachment.toolCallId).toBe("eval-1");
  });

  test("stays standalone and answerable when omp names no tool call", () => {
    const attachment = new ApprovalRouter().attach(approvalRequest("Allow tool: bash"));
    expect(attachment).toEqual({ requestId: "req-1", toolName: "bash" });
  });

  test("keeps the request id when the title names no tool", () => {
    const attachment = new ApprovalRouter().attach(approvalRequest("Something else"));
    expect(attachment).toEqual({ requestId: "req-1" });
  });
});
