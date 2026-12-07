// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { createContext } from "react";

/**
 * Reader preferences for transcript blocks; a null line count means that block never collapses.
 */
export interface TranscriptPreferences {
  // Whether running tool output grows past its collapsed preview until the tool finishes.
  readonly autoExpandOutput: boolean;
  // Lines a collapsed tool input shows.
  readonly inputPreviewLines: number | null;
  // Lines a collapsed tool output shows.
  readonly outputPreviewLines: number | null;
  // Lines a collapsed thinking block shows.
  readonly thinkingPreviewLines: number | null;
}

/**
 * Preferences of a transcript rendered without host settings: today's preview sizes.
 */
export const DEFAULT_TRANSCRIPT_PREFERENCES: TranscriptPreferences = {
  autoExpandOutput: false,
  inputPreviewLines: 1,
  outputPreviewLines: 1,
  thinkingPreviewLines: 5,
};

/**
 * The transcript's reader preferences, provided once at its root.
 */
export const TranscriptPreferencesContext = createContext(DEFAULT_TRANSCRIPT_PREFERENCES);
