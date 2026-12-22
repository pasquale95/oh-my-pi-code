// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { LoopMarkDetails } from "../../../protocol/host-state";
import type { SessionEntry } from "../../../protocol/omp";

/**
 * Names the loop change a divider marks.
 *
 * @param mark the loop change
 * @returns the text in the middle of the divider
 */
function describeMark(mark: LoopMarkDetails): string {
  switch (mark.change) {
    case "enabled":
      return l10n.t("Loop mode enabled");
    case "paused":
      return l10n.t("Loop paused, needs a prompt");
    case "disabled":
      return l10n.t("Loop mode disabled");
    case "repeated":
      return mark.total === undefined
        ? l10n.t("Loop repetition {0}", mark.run)
        : l10n.t("Loop repetition {0} of {1}", mark.run, mark.total);
  }
}

/**
 * Draws a wave across the transcript where the loop turned on, repeated, paused or ended.
 *
 * @param entry the loop entry the transcript store added
 * @returns the divider with the loop change in the middle
 */
export function LoopDivider({
  entry,
}: {
  entry: Extract<SessionEntry, { type: "custom_message" }>;
}): ReactNode {
  // The host creates these entries, so their details always carry the loop change.
  const label = describeMark(entry.details as LoopMarkDetails);

  return (
    <div className="omp-loop-divider" role="separator" aria-label={label}>
      <span>{label}</span>
    </div>
  );
}
