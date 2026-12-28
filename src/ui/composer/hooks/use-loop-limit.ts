// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useState } from "react";
import type { RpcSessionState } from "../../../protocol/omp";
import { formatDuration } from "../../helpers/format";

/**
 * A loop that is on, as omp reports it in the session state.
 */
export type Loop = NonNullable<RpcSessionState["loop"]>;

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
