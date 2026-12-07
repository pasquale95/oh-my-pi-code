// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { formatAge } from "./format-age";

const MINUTE = 60 * 1000;

describe("formatAge", () => {
  test("reads a recent time relatively and a fresh one as now", () => {
    // Five minutes ago counts in minutes; seconds ago reads as now.
    expect(formatAge(Date.now() - 5 * MINUTE)).toMatch(/5 minutes ago/);
    expect(formatAge(new Date(Date.now() - 1000).toISOString())).toBe("just now");
  });

  test("shows the date once a week old", () => {
    // A month old time is no longer relative.
    expect(formatAge(Date.now() - 30 * 24 * 60 * MINUTE)).not.toMatch(/ago/);
  });

  test("shows an em dash for a missing or invalid time", () => {
    // Nothing usable to format.
    expect(formatAge(undefined)).toBe("—");
    expect(formatAge("not a date")).toBe("—");
  });
});
