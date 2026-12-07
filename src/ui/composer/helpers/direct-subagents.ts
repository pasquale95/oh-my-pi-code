// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { SubagentSnapshot } from "../../../protocol/host-state";

/**
 * Lists the workers that the conversation on screen can open, in any status. A
 * conversation opens only its direct children: a worker's parent is its id up
 * to the last dot, and workers without a dot belong to the main chat. Deeper
 * descendants stay hidden until their own parent is open.
 *
 * @param subagents the worker registry
 * @param scope the id of the subagent whose direct children count, or undefined for the main chat's workers
 * @returns the direct children, in registry order
 */
export function directSubagents(
  subagents: readonly SubagentSnapshot[],
  scope?: string,
): SubagentSnapshot[] {
  return subagents.filter((worker) => {
    const lastDot = worker.id.lastIndexOf(".");
    const parent = lastDot === -1 ? undefined : worker.id.slice(0, lastDot);

    return parent === scope;
  });
}

/**
 * Tells whether a worker still has work ahead, running or waiting to start.
 *
 * @param worker the worker to check
 * @returns whether the worker is live
 */
export function isLive(worker: SubagentSnapshot): boolean {
  return worker.status === "running" || worker.status === "pending";
}
