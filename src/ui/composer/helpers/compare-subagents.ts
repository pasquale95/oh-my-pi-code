// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { SubagentSnapshot } from "../../../protocol/host-state";
import type { WebviewDisplaySettings } from "../../../protocol/webview-messages";
import { subagentName } from "../../helpers/subagent-name";

/**
 * Compares two workers in the same conversation for the dock list only.
 *
 * @param left first worker
 * @param right second worker
 * @param order how to order the filtered registry
 * @returns negative when the first worker belongs earlier, zero to retain registry order
 */
export function compareSubagents(
  left: SubagentSnapshot,
  right: SubagentSnapshot,
  order: Exclude<WebviewDisplaySettings["subagentSortOrder"], "default">,
): number {
  // Nested names omit the parent path.
  if (order === "alphabetical") {
    return (
      subagentName(left.id).localeCompare(subagentName(right.id)) || left.id.localeCompare(right.id)
    );
  }

  // A missing invocation has no reliable position, even when its result survived.
  if (left.launchRank === undefined || right.launchRank === undefined) {
    return Number(left.launchRank === undefined) - Number(right.launchRank === undefined);
  }

  // Reverse batches only. The registry already orders each batch by index and ID.
  return order === "newestFirst"
    ? right.launchRank - left.launchRank
    : left.launchRank - right.launchRank;
}
