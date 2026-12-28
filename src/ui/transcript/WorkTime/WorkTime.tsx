// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { formatDuration } from "@oh-my-pi/pi-utils/format";
import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { WalkingPi } from "../WalkingPi/WalkingPi";

/**
 * Closes a finished run of steps with how long it took.
 *
 * @param durationMs the run's time in milliseconds, absent when unknown
 * @returns the line under the run's last step
 */
export function WorkTime({ durationMs }: { durationMs?: number }): ReactNode {
  return (
    <div className="omp-operation omp-work-time">
      <span className="omp-operation-icon" aria-hidden>
        <WalkingPi />
      </span>
      {durationMs === undefined
        ? l10n.t("Worked")
        : l10n.t("Worked for {0}", formatDuration(durationMs))}
    </div>
  );
}
