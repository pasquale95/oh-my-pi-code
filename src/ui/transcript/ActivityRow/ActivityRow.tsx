// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";
import { useHostSnapshot } from "../../state/use-host-snapshot";
import { ActivityIndicator } from "../ActivityIndicator/ActivityIndicator";

const ACTIVITY_FIELDS = [
  "connectionState",
  "pendingAsk",
  "pendingApprovals",
  "pendingGenericRequests",
  "sessionState",
  "isStreaming",
  "advisorWait",
] as const;

/**
 * Finds when the agent began the run it is on: at the first message after the last reply that did
 * not stop for a tool. Of several prompts before the first reply only the last one counts, because
 * the ones before it were given up.
 *
 * @param snapshot the rendered host snapshot
 * @returns the time in epoch milliseconds, or undefined while no run is under way
 */
function selectRunStart(snapshot: HostSnapshot | undefined): number | undefined {
  if (!snapshot?.isStreaming) {
    return undefined;
  }

  // Walk back to the end of the run before, keeping the earliest message on the way.
  let start: number | undefined;
  let isAfterPrompt = false;
  for (let index = snapshot.entries.length - 1; index >= 0; index--) {
    const entry = snapshot.entries[index]!;
    if (entry.type !== "message") {
      continue;
    }
    const { message } = entry;
    if (message.role === "assistant" && message.stopReason !== "toolUse") {
      break;
    }
    if (message.role === "assistant" || (message.role === "user" && !isAfterPrompt)) {
      start = message.timestamp;
      isAfterPrompt = message.role === "user";
    }
  }

  return start;
}

/**
 * Keeps what the agent does in view above the message box, wherever the transcript is scrolled.
 *
 * @param store the rendered host store
 * @returns the activity row, or nothing while the agent is idle
 */
export function ActivityRow({ store }: { store: HostStore }): ReactNode {
  const snapshot = useHostSnapshot(store, ACTIVITY_FIELDS);
  const startedAt = useHostSelector(store, selectRunStart);

  return snapshot ? <ActivityIndicator snapshot={snapshot} startedAt={startedAt} /> : null;
}
