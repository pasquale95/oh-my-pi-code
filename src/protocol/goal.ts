// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { RpcSessionState } from "./omp";

/**
 * The goal of a session, as omp reports it: objective, status, budget and usage.
 */
export type Goal = NonNullable<RpcSessionState["goal"]>["goal"];

/**
 * Reads the goal the session still has. omp reports a completed or dropped goal once more
 * without a later "no goal" event, so those two count as gone.
 *
 * @param state the goal state omp reports, if any
 * @returns the goal, or undefined when there is none or it ended
 */
export function liveGoal(state: RpcSessionState["goal"] | undefined): Goal | undefined {
  const goal = state?.goal;

  return goal && goal.status !== "complete" && goal.status !== "dropped" ? goal : undefined;
}
