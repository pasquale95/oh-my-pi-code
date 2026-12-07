// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { displayLocale } from "../l10n";

// Times younger than this show a relative time; older ones show their date.
const RELATIVE_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;

// Units for relative times, largest first, each with its length in milliseconds.
const RELATIVE_UNITS = [
  ["day", 24 * 60 * 60 * 1000],
  ["hour", 60 * 60 * 1000],
  ["minute", 60 * 1000],
] as const;

/**
 * Formats a past timestamp for display: a relative time such as "5 minutes ago" for
 * times younger than a week, otherwise the date, and an em dash when it is invalid.
 *
 * @param timestamp an ISO timestamp or epoch milliseconds
 * @returns the formatted timestamp or an em dash
 */
export function formatAge(timestamp: string | number | undefined): string {
  if (timestamp === undefined || timestamp === "") {
    return "—";
  }
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }

  // A week or more ago keeps the full date, which reads better than a large count of days.
  const elapsed = Date.now() - date.getTime();
  if (elapsed >= RELATIVE_LIMIT_MS) {
    return date.toLocaleString(displayLocale(), { dateStyle: "medium", timeStyle: "short" });
  }

  // Count in the largest unit that fits; under a minute, and a clock ahead of the file, read as now.
  const relative = new Intl.RelativeTimeFormat(displayLocale());
  for (const [unit, length] of RELATIVE_UNITS) {
    if (elapsed >= length) {
      return relative.format(-Math.floor(elapsed / length), unit);
    }
  }

  return l10n.t("just now");
}
