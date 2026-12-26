// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { resolveThresholdTokens } from "@oh-my-pi/pi-agent-core/compaction";
import { expect, test } from "bun:test";
import { compactionMarks, isContextHot } from "./compaction-marks";

test("the compaction mark is where omp compacts with its default settings", () => {
  for (const window of [8_000, 16_384, 20_000, 32_000, 128_000, 200_000, 400_000, 1_000_000]) {
    const threshold = resolveThresholdTokens(window, { enabled: true, keepRecentTokens: 20_000 });
    expect(compactionMarks(window)?.compact).toBeCloseTo((threshold / window) * 100, 6);
  }
});

test("the summary is prepared ahead of the compaction, within omp's limits", () => {
  expect(compactionMarks(200_000)?.prepare).toBeCloseTo(74.375, 3);
  expect(compactionMarks(1_000_000)?.prepare).toBeCloseTo(65.8, 3);
  expect(compactionMarks(0)).toBeUndefined();
});

test("the warning starts at the first mark, or at 80% without auto-compaction", () => {
  const marks = compactionMarks(1_000_000);
  expect(isContextHot(65, marks)).toBe(false);
  expect(isContextHot(66, marks)).toBe(true);
  expect(isContextHot(79, undefined)).toBe(false);
  expect(isContextHot(80, undefined)).toBe(true);
});
