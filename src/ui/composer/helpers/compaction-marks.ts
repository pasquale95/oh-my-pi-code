// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { CompactionBoundaries } from "../../../protocol/omp";

// How full the context is when it takes the warning color although no compaction is expected.
const HOT_PERCENT = 80;

/**
 * Tells whether the context is full enough to warn the user: from the point
 * where omp prepares a compaction, or runs it when it prepares none, or from a
 * fixed share when none is expected.
 *
 * @param percent how full the context window is
 * @param marks where omp compacts, when it does so on its own
 * @returns true when the usage takes the warning color
 */
export function isContextHot(percent: number, marks: CompactionBoundaries | undefined): boolean {
  return percent >= (marks?.speculationPercent ?? marks?.thresholdPercent ?? HOT_PERCENT);
}
