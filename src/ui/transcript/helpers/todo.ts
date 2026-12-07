// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { RpcSessionState } from "../../../protocol/omp";

/**
 * Counts a plan's closed tasks, the completed and abandoned ones, against all its tasks.
 *
 * @param phases the plan's phases
 * @returns the closed and total task counts
 */
export function todoProgress(phases: RpcSessionState["todoPhases"]): {
  closed: number;
  total: number;
} {
  const tasks = phases.flatMap((phase) => phase.tasks);

  return {
    closed: tasks.filter((task) => task.status === "completed" || task.status === "abandoned")
      .length,
    total: tasks.length,
  };
}
