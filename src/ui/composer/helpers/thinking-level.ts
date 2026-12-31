// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { RpcSessionState } from "../../../protocol/omp";

/**
 * Names a thinking level, in the display language. A level omp adds before this
 * extension knows it shows its raw wire value, never another level's label.
 *
 * @param level the level omp reported or the slider sets
 * @returns the label shown for the level
 */
export function levelLabel(level: string): string {
  switch (level) {
    case "inherit":
      return l10n.t("Inherit");
    case "off":
      return l10n.t("Off");
    case "minimal":
      return l10n.t("Minimal");
    case "low":
      return l10n.t("Low");
    case "medium":
      return l10n.t("Medium");
    case "high":
      return l10n.t("High");
    case "xhigh":
      return l10n.t("Extra High");
    case "max":
      return l10n.t("Max");
    case "persistent":
      return l10n.t("Persistent");
    case "auto":
      return l10n.t("Auto");
    default:
      return level;
  }
}

/**
 * Lists the levels the session can select, Auto included. The CLI's own list is the
 * authority: it drops efforts above the model's ceiling, and Off for a model that always
 * thinks. States without that list fall back to the model's effort metadata.
 *
 * @param sessionState the CLI's current session state
 * @returns the selectable levels, empty when the model has no thinking control
 */
export function sessionThinkingLevels(
  sessionState: RpcSessionState | undefined,
): readonly string[] {
  const efforts = sessionState?.model?.thinking?.efforts;

  return sessionState?.thinkingLevels ?? (efforts ? ["off", "auto", ...efforts] : []);
}
