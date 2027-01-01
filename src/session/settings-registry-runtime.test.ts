// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { SettingsStorePort } from "../ports/settings";
import { SettingsRegistry } from "./settings-registry-runtime";

/**
 * Builds a registry over fixed stored values.
 *
 * @param values the stored values, keyed by setting key
 * @returns a registry that reads them
 */
function registry(values: Record<string, unknown>): SettingsRegistry {
  return new SettingsRegistry({
    read: (key: string) => values[key],
  } as unknown as SettingsStorePort);
}

test("preview sizes are whole lines of at least one, and an invalid value uses the default", () => {
  const settings = registry({
    "omp.transcript.toolInputPreviewLines": 2.6,
    "omp.transcript.toolOutputPreviewLines": -3,
    "omp.transcript.thinkingPreviewLines": "many",
  }).displaySettings();
  expect(settings.toolInputPreviewLines).toBe(3);
  expect(settings.toolOutputPreviewLines).toBe(1);
  expect(settings.thinkingPreviewLines).toBe(5);
});

test("reads a valid subagent sort order and falls back when unset", () => {
  expect(
    registry({ "omp.subagents.sortOrder": "oldestFirst" }).displaySettings().subagentSortOrder,
  ).toBe("oldestFirst");
  expect(registry({}).displaySettings().subagentSortOrder).toBe("newestFirst");
});

test("a section whose collapse switch is off never collapses", () => {
  const settings = registry({
    "omp.transcript.collapseToolOutput": false,
    "omp.transcript.collapseLongThinking": false,
  }).displaySettings();
  expect(settings.toolOutputPreviewLines).toBeNull();
  expect(settings.thinkingPreviewLines).toBeNull();
  expect(settings.toolInputPreviewLines).toBe(5);
});
