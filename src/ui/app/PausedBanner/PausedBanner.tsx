// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { memo, type ReactNode } from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";

/**
 * Reports whether a live omp says the user's pause is on, with or without a running turn.
 *
 * @param snapshot the rendered host snapshot
 * @returns true when the banner should show
 */
function selectIsPaused(snapshot: HostSnapshot | undefined): boolean {
  return snapshot?.sessionState?.paused === true && snapshot.connectionState !== "dead";
}

/**
 * Says that the agents are paused and lets them continue. It stands apart from the activity row,
 * which hides while a question is open, so the resume is always in reach.
 *
 * @param store the authoritative host store supplying the pause and receiving the resume
 * @returns the banner, or null while nothing is paused
 */
export const PausedBanner = memo(function PausedBanner({ store }: { store: HostStore }): ReactNode {
  // Only the yes-or-no answer is subscribed, so streamed tokens do not render the banner.
  const isPaused = useHostSelector(store, selectIsPaused);
  if (!isPaused) {
    return null;
  }

  return (
    <section className="omp-banner" role="status">
      <div className="omp-banner-actions">
        {/* A step that already started runs to its end, so the text never says all work stopped. */}
        <span>
          {l10n.t(
            "Paused. Each agent stops before its next step, and messages wait until you resume",
          )}
        </span>
        <button
          type="button"
          className="omp-secondary-button"
          onClick={() => store.sendIntent({ kind: "setPaused", paused: false })}
        >
          {l10n.t("Resume")}
        </button>
      </div>
    </section>
  );
});
