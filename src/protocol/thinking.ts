// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * User-selectable thinking levels accepted by the omp wire protocol.
 *
 * The command's declared level type is const-enum-backed, so callers use
 * plain string literals matching the wire values. omp also accepts "auto",
 * although its declared ThinkingLevel type omits it.
 *
 * Keep this union closed: set_thinking_level accepts unsupported strings
 * without an error but can leave thinkingLevel undefined. Callers must
 * select a known value or a model's supported thinking.efforts entry.
 */
export type ThinkingLevelSetting =
  | "inherit"
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "persistent"
  | "auto";

const THINKING_LEVEL_SETTINGS: readonly ThinkingLevelSetting[] = [
  "inherit",
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "persistent",
  "auto",
];

/**
 * Narrows a raw string (e.g. a catalog `thinking.efforts` entry) to a
 * settable level.
 *
 * @param value the raw level string
 * @returns the value as a ThinkingLevelSetting, or undefined when unknown
 */
export function asThinkingLevelSetting(value: string): ThinkingLevelSetting | undefined {
  return (THINKING_LEVEL_SETTINGS as readonly string[]).includes(value)
    ? (value as ThinkingLevelSetting)
    : undefined;
}
