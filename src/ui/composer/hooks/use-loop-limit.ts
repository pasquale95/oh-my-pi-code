// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useState } from "react";
import type { RpcSessionState } from "../../../protocol/omp";

/**
 * A loop that is on, as omp reports it in the session state.
 */
export type Loop = NonNullable<RpcSessionState["loop"]>;

/**
 * Shortens a duration to its two largest units.
 *
 * @param ms the duration in milliseconds; a negative one reads as zero
 * @returns the duration, such as `1h5m`, `2h`, `1m30s` or `45s`
 */
export function formatDuration(ms: number): string {
  // A passed deadline reads as zero until omp ends the loop.
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) {
    return `${Math.floor(minutes / 60)}h${minutes % 60 ? `${minutes % 60}m` : ""}`;
  }

  if (minutes > 0) {
    return `${minutes}m${seconds % 60 ? `${seconds % 60}s` : ""}`;
  }

  return `${seconds}s`;
}

/**
 * Describes how much of a loop is left, and keeps a time limit counting down.
 *
 * @param loop the loop omp reports
 * @returns the short text for the dock, and the name and value of what is left
 */
export function useLoopLimit({ limit }: Loop): { short: string; name: string; value: string } {
  // Only a time limit changes without news from omp, so only it needs a clock.
  const [now, setNow] = useState(() => Date.now());
  const hasDeadline = limit?.kind === "duration";
  useEffect(() => {
    if (!hasDeadline) {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), 1000);

    return () => clearInterval(timer);
  }, [hasDeadline]);

  // A loop without a limit repeats until it is stopped.
  if (!limit) {
    return { short: "∞", name: l10n.t("Limit"), value: l10n.t("No limit") };
  }
  if (limit.kind === "duration") {
    const left = formatDuration(limit.deadlineMs - now);

    return {
      short: left,
      name: l10n.t("Time left"),
      value: l10n.t("{0} of {1}", left, formatDuration(limit.durationMs)),
    };
  }

  return {
    short: `${limit.remaining}/${limit.initial}`,
    name: l10n.t("Repetitions left"),
    value: l10n.t("{0} of {1}", limit.remaining, limit.initial),
  };
}
