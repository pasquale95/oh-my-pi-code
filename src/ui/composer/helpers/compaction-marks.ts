// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Where omp prepares and runs auto-compaction, as percentages of the context window.
 */
export interface CompactionMarks {
  // Where omp starts to write the summary in the background, absent when there is no room to start early.
  readonly prepare?: number;
  // Where omp replaces the conversation with the summary.
  readonly compact: number;
}

// omp's defaults: the share and the least number of tokens it keeps free, and the
// most tokens it lets a conversation reach.
const RESERVE_SHARE = 0.15;
const MIN_RESERVE = 16_384;
const MAX_THRESHOLD = 690_000;

// How far ahead of the compaction omp prepares the summary, as a share of its threshold.
const LEAD_SHARE = 0.125;
const MIN_LEAD = 8_192;
const MAX_LEAD = 32_000;

// How full the context is when it takes the warning color although no compaction is expected.
const HOT_PERCENT = 80;

/**
 * Estimates where omp compacts a conversation, with the formula omp uses when
 * its compaction settings are untouched.
 *
 * shortcut: a custom threshold moves omp's real positions but not these, and some models and
 * strategies prepare no summary, replace this with omp's own positions once its session state
 * reports them.
 *
 * @param contextWindow the size of the model's context window in tokens
 * @returns the positions, or undefined when the window is unknown
 */
export function compactionMarks(contextWindow: number | undefined): CompactionMarks | undefined {
  if (!contextWindow || contextWindow <= 0) {
    return undefined;
  }

  // Small windows cannot spare the least reserve, so they keep only their share free.
  const share = Math.floor(contextWindow * RESERVE_SHARE);
  const reserve = MIN_RESERVE >= contextWindow - share ? share : Math.max(share, MIN_RESERVE);
  const threshold = Math.min(contextWindow - reserve, MAX_THRESHOLD);

  // The summary starts a little earlier, so it is ready when the threshold is reached.
  const lead = Math.min(MAX_LEAD, Math.max(MIN_LEAD, Math.floor(threshold * LEAD_SHARE)));

  return {
    prepare: threshold > lead ? ((threshold - lead) / contextWindow) * 100 : undefined,
    compact: (threshold / contextWindow) * 100,
  };
}

/**
 * Tells whether the context is full enough to warn the user: from the point
 * where omp prepares a compaction, or runs it when it prepares none, or from a
 * fixed share when none is expected.
 *
 * @param percent how full the context window is
 * @param marks where omp compacts, when it does so on its own
 * @returns true when the usage takes the warning color
 */
export function isContextHot(percent: number, marks: CompactionMarks | undefined): boolean {
  return percent >= (marks?.prepare ?? marks?.compact ?? HOT_PERCENT);
}
