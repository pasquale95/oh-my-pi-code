// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useState, type ReactNode } from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import { formatDuration } from "../../helpers/format";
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
function activityLabel(snapshot: ActivitySnapshot): string | undefined {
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
  // Paused agents do not work; the paused banner says so instead.
  if (snapshot.sessionState?.paused) {
    return undefined;
  }
  if (snapshot.advisorWait) {
    return advisorWaitLabel(snapshot.advisorWait);
  }

  return snapshot.isStreaming ? l10n.t("Working") : undefined;
}

/**
 * Counts the time since the agent started, second by second.
 *
 * @param startedAt when it started, in epoch milliseconds
 * @returns the running time
 */
function RunningTime({ startedAt }: { startedAt: number }): ReactNode {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);

    return () => clearInterval(timer);
  }, []);

  // Only whole seconds that passed count.
  const seconds = Math.floor((now - startedAt) / 1000);

  return <span className="omp-activity-time">{formatDuration(seconds * 1000)}</span>;
}

/**
 * Shows current host work or a blocking request.
 *
 * @param snapshot the authoritative host state, including connection and pending requests
 * @param startedAt when the work started, in epoch milliseconds, absent when unknown
 * @returns a static waiting row, pi walking beside its work, or nothing when inactive
 */
export function ActivityIndicator({
  snapshot,
  startedAt,
}: {
  snapshot: ActivitySnapshot;
  startedAt?: number;
}): ReactNode {
  // Nothing is shown while the host is idle, disconnected, or asking a question.
  const label = activityLabel(snapshot);
  if (!label) {
    return null;
  }
  const isWaiting =
    snapshot.pendingApprovals.length > 0 || snapshot.pendingGenericRequests.length > 0;

  return (
    <div className="omp-activity" data-running={!isWaiting}>
      {!isWaiting ? (
        <span className="omp-operation-icon" aria-hidden>
          <WalkingPi squash={!!snapshot.sessionState?.isCompacting} />
        </span>
      ) : null}
      {/* The time stays out of the status, so a screen reader does not announce every second. */}
      <span
        className="omp-activity-label"
        title={label}
        data-running={!isWaiting}
        role="status"
        aria-atomic="true"
      >
        {label}
      </span>
      {!isWaiting ? <span className="omp-running-dots" aria-hidden /> : null}
      {!isWaiting && startedAt !== undefined ? <RunningTime startedAt={startedAt} /> : null}
    </div>
  );
}
