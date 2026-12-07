// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";

/**
 * Tells the reader that a compaction or handoff replaced earlier messages, and
 * offers to show or hide them above the messages omp still keeps. It sits on the
 * timeline as a hollow node joined to the first kept message by a dashed line while
 * the history is hidden, and as a regular node and line once it is shown.
 *
 * @param count how many earlier messages exist
 * @param expanded whether those messages are currently shown
 * @param disabled whether the transcript cannot be rebuilt right now
 * @param onToggle asks the host to show or hide the earlier messages
 * @returns the timeline node at the top of the transcript
 */
export function EarlierHistory({
  count,
  expanded,
  disabled,
  onToggle,
}: {
  count: number;
  expanded: boolean;
  disabled: boolean;
  onToggle: () => void;
}): ReactNode {
  // Both branches are whole sentences so a translation can place the count freely.
  const summary = expanded
    ? count === 1
      ? l10n.t("Showing 1 earlier message")
      : l10n.t("Showing {0} earlier messages", count)
    : count === 1
      ? l10n.t("1 earlier message hidden")
      : l10n.t("{0} earlier messages hidden", count);

  return (
    <div className="omp-operation omp-earlier-history" data-expanded={expanded}>
      <span className="omp-operation-dot" aria-hidden />
      <span>{summary}</span>
      <button
        type="button"
        className="omp-earlier-history-toggle"
        aria-expanded={expanded}
        aria-label={expanded ? l10n.t("Hide earlier messages") : l10n.t("Show earlier messages")}
        disabled={disabled}
        onClick={onToggle}
      >
        {expanded ? l10n.t("Hide") : l10n.t("Show")}
      </button>
    </div>
  );
}
