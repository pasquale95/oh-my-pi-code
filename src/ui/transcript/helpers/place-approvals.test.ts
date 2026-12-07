// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type { PendingApproval } from "../../../protocol/host-state";
import { placeApprovals } from "./place-approvals";

function approval(requestId: string, toolCallId?: string): PendingApproval {
  return { requestId, title: `Allow ${requestId}`, options: ["Approve", "Deny"], toolCallId };
}

describe("placeApprovals", () => {
  test("groups approvals on their visible tool and preserves arrival order", () => {
    const placed = placeApprovals(
      [approval("first", "tool"), approval("second", "tool")],
      new Set(["tool"]),
    );

    expect(placed.grouped.get("tool")?.map((item) => item.requestId)).toEqual(["first", "second"]);
    expect(placed.unattached).toEqual([]);
  });

  test("keeps approvals answerable when their tool is not visible or missing", () => {
    const ambiguous = approval("ambiguous");
    const missing = approval("missing", "not-visible");

    const placed = placeApprovals([ambiguous, missing], new Set(["tool"]));

    expect(placed.grouped.size).toBe(0);
    expect(placed.unattached).toEqual([ambiguous, missing]);
  });

  test("mixes matched and unmatched approvals without dropping either", () => {
    const matched = approval("matched", "tool");

    const placed = placeApprovals([matched, approval("ambiguous")], new Set(["tool"]));

    expect(placed.grouped.get("tool")).toEqual([matched]);
    expect(placed.unattached.map((item) => item.requestId)).toEqual(["ambiguous"]);
  });
});
