// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { displayLocale } from "../../l10n";

/**
 * Copies text to the system clipboard.
 *
 * @param text the text to copy
 */
export function copyText(text: string): void {
  void navigator.clipboard.writeText(text);
}

/**
 * Formats a message start timestamp as a local wall-clock time.
 *
 * @param timestamp an ISO timestamp or epoch milliseconds, or undefined
 * @returns the formatted time, or undefined
 */
export function formatTime(timestamp: string | number | undefined): string | undefined {
  if (timestamp === undefined) {
    return undefined;
  }
  const date = new Date(timestamp);

  return Number.isNaN(date.getTime())
    ? undefined
    : date.toLocaleTimeString(displayLocale(), {
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
}
