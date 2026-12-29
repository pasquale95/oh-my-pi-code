// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { resolveThresholdTokens } from "@oh-my-pi/pi-agent-core/compaction";
import { expect, test } from "bun:test";
import { compactionMarks, isContextHot } from "./compaction-marks";

test("the compaction mark is where omp compacts with its default settings", () => {
  // Context windows from small to very large.
  for (const window of [8_000, 16_384, 20_000, 32_000, 128_000, 200_000, 400_000, 1_000_000]) {
    // omp's own threshold for this window.
    const threshold = resolveThresholdTokens(window, { enabled: true, keepRecentTokens: 20_000 });

    // The mark sits at the same percentage.
    expect(compactionMarks(window)?.compact).toBeCloseTo((threshold / window) * 100, 6);
  }
});

test("the summary is prepared ahead of the compaction, within omp's limits", () => {
  // Each window size has its own preparation mark, and an empty window has none.
  expect(compactionMarks(200_000)?.prepare).toBeCloseTo(74.375, 3);
  expect(compactionMarks(1_000_000)?.prepare).toBeCloseTo(65.8, 3);
  expect(compactionMarks(0)).toBeUndefined();
});

test("a window too small to prepare ahead warns only where omp compacts", () => {
  for (const window of [8_000, 20_000]) {
    // The summary would have to start before the conversation does.
    const marks = compactionMarks(window)!;

    // An empty window is not hot, and one at the compaction is.
    expect(marks.prepare).toBeUndefined();
    expect([isContextHot(0, marks), isContextHot(marks.compact, marks)]).toEqual([false, true]);
  }
});

test("the warning starts at the first mark, or at 80% without auto-compaction", () => {
  // Marks of a window with auto-compaction.
  const marks = compactionMarks(1_000_000);

  // The warning turns on just past the first mark, or at 80% without marks.
  expect(isContextHot(65, marks)).toBe(false);
  expect(isContextHot(66, marks)).toBe(true);
  expect(isContextHot(79, undefined)).toBe(false);
  expect(isContextHot(80, undefined)).toBe(true);
});
