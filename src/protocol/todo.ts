// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { isRecord } from "./json";
import type { RpcSessionState } from "./omp";

type TodoPhase = RpcSessionState["todoPhases"][number];

/** Lists the statuses accepted in omp's Todo snapshots. */
const TODO_STATUSES: Record<string, true> = {
  pending: true,
  in_progress: true,
  completed: true,
  abandoned: true,
};

/**
 * Validates one phase of omp's Todo snapshot.
 *
 * @param value the untrusted phase value
 * @returns true if value is a Todo phase
 */
function isTodoPhase(value: unknown): value is TodoPhase {
  if (!isRecord(value) || typeof value.name !== "string" || !Array.isArray(value.tasks)) {
    return false;
  }

  // Keep malformed tasks out of the checklist.
  return value.tasks.every(
    (task) =>
      isRecord(task) &&
      typeof task.content === "string" &&
      typeof task.status === "string" &&
      Object.hasOwn(TODO_STATUSES, task.status),
  );
}

/**
 * Reads a validated plan from the object omp stores it on: the details of a
 * Todo tool result, the data of a saved plan edit, or a todo_updated frame.
 * All carry the phases under the same key.
 *
 * @param holder the untrusted object that carries the phases
 * @returns the validated phases, or undefined when they are missing or malformed
 */
export function parseTodoPhases(holder: unknown): RpcSessionState["todoPhases"] | undefined {
  if (!isRecord(holder) || !Array.isArray(holder.phases)) {
    return undefined;
  }

  return holder.phases.every(isTodoPhase) ? holder.phases : undefined;
}
