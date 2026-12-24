// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { GoalMarkDetails, LoopMarkDetails, ModeMark } from "../../../protocol/host-state";
import type { SessionEntry } from "../../../protocol/omp";

/**
 * Names the loop change a divider marks.
 *
 * @param mark the loop change
 * @returns the text in the middle of the divider
 */
function describeLoop(mark: LoopMarkDetails): string {
  switch (mark.change) {
    case "paused":
      return l10n.t("Loop paused, needs a prompt");
    case "repeated":
      return mark.total === undefined
        ? l10n.t("Loop repetition {0}", mark.run)
        : l10n.t("Loop repetition {0} of {1}", mark.run, mark.total);
  }
}

/**
 * Names the goal change a divider marks.
 *
 * @param mark the goal change
 * @returns the text in the middle of the divider
 */
function describeGoal(mark: GoalMarkDetails): string {
  switch (mark.change) {
    case "started":
      return l10n.t("Goal started");
    case "paused":
      return l10n.t("Goal paused");
    case "resumed":
      return l10n.t("Goal resumed");
    case "budgetReached":
      return l10n.t("Goal budget reached");
    case "completed":
      return l10n.t("Goal completed");
    case "dropped":
      return l10n.t("Goal dropped");
  }
}

/**
 * Draws a wave across the transcript where a loop or a goal changed.
 *
 * @param entry the loop or goal entry the transcript store added
 * @returns the divider with the change in the middle
 */
export function ModeDivider({
  entry,
}: {
  entry: Extract<SessionEntry, { type: "custom_message" }>;
}): ReactNode {
  // The host creates these entries, so their details always match their type.
  const mark = { customType: entry.customType, details: entry.details } as ModeMark;
  const label =
    mark.customType === "loop" ? describeLoop(mark.details) : describeGoal(mark.details);

  return (
    <div className="omp-mode-divider" role="separator" aria-label={label}>
      <span>{label}</span>
    </div>
  );
}
