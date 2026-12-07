// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { PendingApproval } from "../../../protocol/host-state";

/** Approval placement: matched groups plus approvals without a visible target. */
export interface PlacedApprovals {
  // Approvals that landed on a visible tool call, keyed by its id.
  readonly grouped: ReadonlyMap<string, PendingApproval[]>;
  // Approvals with no visible target, rendered on their own.
  readonly unattached: readonly PendingApproval[];
}

/**
 * Splits pending approvals into those placed on a visible tool call and those
 * that must render on their own. Pure and framework-free so the placement
 * policy is testable without any DOM.
 *
 * @param approvals the pending approvals to place
 * @param visibleToolCallIds tool calls the transcript currently renders
 * @returns approvals grouped by visible tool call, plus unattached approvals
 */
export function placeApprovals(
  approvals: readonly PendingApproval[],
  visibleToolCallIds: ReadonlySet<string>,
): PlacedApprovals {
  // One bucket per visible tool call, in approval arrival order.
  const grouped = new Map<string, PendingApproval[]>();
  const unattached: PendingApproval[] = [];
  for (const approval of approvals) {
    const toolCallId = approval.toolCallId;
    if (!toolCallId || !visibleToolCallIds.has(toolCallId)) {
      unattached.push(approval);

      continue;
    }
    const group = grouped.get(toolCallId);
    if (group) {
      group.push(approval);
    } else {
      grouped.set(toolCallId, [approval]);
    }
  }

  return { grouped, unattached };
}
