// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { searchByFields } from "./field-search";

test("rejects an ambiguous long field quickly instead of trying every word combination", () => {
  // Words that are prefixes of each other once made the reordered-word check try every combination.
  const field = Array.from({ length: 30 }, (_, index) => "a".repeat(index + 1)).join(" ");
  const started = performance.now();

  expect(searchByFields([field], `${"a".repeat(200)}b`, (text) => [text])).toEqual([]);
  expect(performance.now() - started).toBeLessThan(100);
});
