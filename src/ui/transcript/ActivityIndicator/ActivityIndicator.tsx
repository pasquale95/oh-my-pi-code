// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import { WalkingPi } from "../WalkingPi/WalkingPi";

/**
 * Names the advisors the paused agent waits for.
 *
 * @param advisors the named advisors, empty when only the unnamed default advisor reviews
 * @returns the translated waiting text
 */
function advisorWaitLabel(advisors: readonly string[]): string {
  return advisors.length > 0
    ? l10n.t("Waiting for review by {0}", advisors.join(", "))
    : l10n.t("Waiting for advisor review");
}

/**
 * Host fields that decide whether and how activity is shown.
 */
type ActivitySnapshot = Pick<
  HostSnapshot,
  | "connectionState"
  | "pendingAsk"
  | "pendingApprovals"
  | "pendingGenericRequests"
  | "sessionState"
  | "isStreaming"
  | "advisorWait"
>;

/**
 * Describes the current host work or blocking request.
 *
 * @param snapshot the authoritative host state, including connection and pending requests
 * @returns the activity label, or undefined when no activity row is shown
 */
export function activityLabel(snapshot: ActivitySnapshot): string | undefined {
  // A disconnected host cannot still be processing or waiting for a response.
  if (snapshot.connectionState !== "ready" && snapshot.connectionState !== "streaming") {
    return undefined;
  }

  // Pending questions already show their waiting state on the conversation timeline.
  if (snapshot.pendingAsk) {
    return undefined;
  }

  // Blocking requests take precedence over running or compacting work.
  if (snapshot.pendingApprovals.length > 0) {
    return l10n.t("Awaiting approval");
  }
  if (snapshot.pendingGenericRequests.length > 0) {
    return l10n.t("Waiting for answers");
  }
  if (snapshot.sessionState?.isCompacting) {
    return l10n.t("Compacting context");
  }
  if (snapshot.advisorWait) {
    return advisorWaitLabel(snapshot.advisorWait);
  }

  return snapshot.isStreaming ? l10n.t("Working") : undefined;
}

/**
 * Reports whether the agent simply works, rather than compacting, waiting or asking.
 *
 * @param snapshot the authoritative host state, including connection and pending requests
 * @returns true when nothing but the running turn is going on
 */
export function isPlainWork(snapshot: ActivitySnapshot): boolean {
  return (
    activityLabel(snapshot) !== undefined &&
    snapshot.pendingApprovals.length === 0 &&
    snapshot.pendingGenericRequests.length === 0 &&
    !snapshot.sessionState?.isCompacting &&
    !snapshot.advisorWait
  );
}

/**
 * Shows current host work or a blocking request without following transcript scroll.
 *
 * @param snapshot the authoritative host state, including connection and pending requests
 * @param isInRun whether a run's head already shows that the agent works, which leaves this row to
 * assistive technology
 * @returns a static waiting row, pi walking beside its work, or nothing when inactive
 */
export function ActivityIndicator({
  snapshot,
  isInRun = false,
}: {
  snapshot: ActivitySnapshot;
  isInRun?: boolean;
}): ReactNode {
  // Nothing is shown while the host is idle, disconnected, or asking a question.
  const label = activityLabel(snapshot);
  if (!label) {
    return null;
  }
  const isWaiting =
    snapshot.pendingApprovals.length > 0 || snapshot.pendingGenericRequests.length > 0;

  return (
    <div
      className="omp-activity"
      data-running={!isWaiting}
      data-in-run={(isInRun && isPlainWork(snapshot)) || undefined}
      role="status"
      aria-atomic="true"
    >
      {!isWaiting ? (
        <span className="omp-operation-icon" aria-hidden>
          <WalkingPi squash={!!snapshot.sessionState?.isCompacting} />
        </span>
      ) : null}
      <span className="omp-activity-label" data-running={!isWaiting}>
        {label}
      </span>
      {!isWaiting ? <span className="omp-running-dots" aria-hidden /> : null}
    </div>
  );
}
