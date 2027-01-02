// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { BrailleSpinner } from "../BrailleSpinner/BrailleSpinner";
import { Icon } from "../Icon/Icon";

export const AGENT_STATUS = {
  pending: { icon: "circle-outline" },
  running: { icon: "play-circle" },
  completed: { icon: "pass-filled" },
  failed: { icon: "error" },
  aborted: { icon: "circle-slash" },
  unavailable: { icon: "question" },
} as const;

/**
 * Names a lifecycle state for the glyph's accessible label and a finished row's text.
 *
 * @param status the CLI lifecycle state, or unavailable before it is known
 * @returns the translated status label
 */
export function agentStatusLabel(status: keyof typeof AGENT_STATUS): string {
  switch (status) {
    case "pending":
      return l10n.t("Pending");
    case "running":
      return l10n.t("Running");
    case "completed":
      return l10n.t("Completed");
    case "failed":
      return l10n.t("Failed");
    case "aborted":
      return l10n.t("Aborted");
    case "unavailable":
      return l10n.t("Status unavailable");
  }
}

/**
 * Shows the same agent status in a Task row and its transcript header. Running
 * agents show a braille spinner; other states show their status icon.
 *
 * @param status the CLI lifecycle state, or unavailable before it is known
 * @returns the labelled glyph, coloured for its lifecycle state
 */
export function AgentStatus({ status }: { status: keyof typeof AGENT_STATUS }): ReactNode {
  // Terminal states use the existing status icons instead of an animated glyph.
  return (
    <span
      className="omp-agent-status"
      data-status={status}
      role="img"
      aria-label={agentStatusLabel(status)}
    >
      {status === "running" ? <BrailleSpinner /> : <Icon name={AGENT_STATUS[status].icon} />}
    </span>
  );
}
