// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { isContextHot } from "./compaction-marks";

test("the warning starts at the first position omp reports, or at 80% without any", () => {
  // omp prepares the summary ahead.
  const prepared = { thresholdPercent: 69, speculationPercent: 66 };
  expect([isContextHot(65, prepared), isContextHot(66, prepared)]).toEqual([false, true]);

  // omp compacts without preparing.
  const unprepared = { thresholdPercent: 69, speculationPercent: null };
  expect([isContextHot(68, unprepared), isContextHot(69, unprepared)]).toEqual([false, true]);

  // omp does not compact on its own.
  expect([isContextHot(79, undefined), isContextHot(80, undefined)]).toEqual([false, true]);
});
