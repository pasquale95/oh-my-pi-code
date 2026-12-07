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
 * Todo tool result, or the data of a saved plan edit. Both carry the phases
 * under the same key.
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

/**
 * Detects plan changes committed by Todo calls inside an eval result.
 *
 * @param details the untrusted eval result details
 * @returns true when a cell reports a committed Todo status event
 */
export function hasCommittedTodo(details: unknown): boolean {
  // omp puts nested tool status events on each eval cell, including cells before a failure.
  return (
    isRecord(details) &&
    Array.isArray(details.cells) &&
    details.cells.some(
      (cell) =>
        isRecord(cell) &&
        Array.isArray(cell.statusEvents) &&
        cell.statusEvents.some(
          (event) => isRecord(event) && event.op === "todo" && event.committed === true,
        ),
    )
  );
}
