// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { ApprovalRouter, type SelectUiRequest } from "./approval-router";

function approvalRequest(title: string, ids: Partial<SelectUiRequest> = {}): SelectUiRequest {
  return { id: "req-1", title, options: ["Approve", "Deny"], approval: true, ...ids };
}

describe("ApprovalRouter.attach", () => {
  test("attaches to the tool call omp names", () => {
    // Prepare an approval request naming a direct tool call.
    const request = approvalRequest("Allow tool: bash\nCommand: ls", { toolCallId: "tc1" });

    // Correlate the request.
    const attachment = new ApprovalRouter().attach(request);

    // Expect the request to land on the named tool call.
    expect(attachment).toEqual({ requestId: "req-1", toolCallId: "tc1" });
  });

  test("a call made from eval shows on the enclosing eval call", () => {
    // Prepare an approval request for a nested call inside Eval.
    const request = approvalRequest("Allow tool: bash", {
      toolCallId: "inner",
      parentToolCallId: "eval-1",
    });

    // Correlate the request.
    const attachment = new ApprovalRouter().attach(request);

    // Expect the enclosing call id to take precedence over the inner call id.
    expect(attachment).toEqual({ requestId: "req-1", toolCallId: "eval-1" });
  });

  test("ignores an empty parent call id and falls back to the direct call id", () => {
    // Prepare an approval with an empty parent call id alongside a direct call id.
    const request = approvalRequest("Allow tool: bash", {
      toolCallId: "tc1",
      parentToolCallId: "",
    });

    // Correlate the request.
    const attachment = new ApprovalRouter().attach(request);

    // Expect the non-empty direct call id to be used.
    expect(attachment).toEqual({ requestId: "req-1", toolCallId: "tc1" });
  });

  test("stays standalone and answerable when omp names no tool call", () => {
    // Prepare an approval request carrying neither call id.
    const request = approvalRequest("Allow tool: bash");

    // Correlate the request.
    const attachment = new ApprovalRouter().attach(request);

    // Expect the request id to remain without a tool attachment.
    expect(attachment).toEqual({ requestId: "req-1" });
  });

  test("attaches by call id regardless of the request title", () => {
    // Prepare an approval with a non-standard title and a direct call id.
    const request = approvalRequest("Confirm plugin action", { toolCallId: "tc1" });

    // Correlate the request.
    const attachment = new ApprovalRouter().attach(request);

    // Expect placement to follow the id without reading the title.
    expect(attachment).toEqual({ requestId: "req-1", toolCallId: "tc1" });
  });
});
