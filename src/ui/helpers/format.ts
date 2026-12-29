// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Shortens a duration to its two largest units.
 *
 * @param ms the duration in milliseconds; a negative one reads as zero
 * @returns the duration, such as `1h5m`, `2h`, `1m30s` or `45s`
 */
export function formatDuration(ms: number): string {
  // A passed deadline reads as zero until omp ends the loop.
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) {
    return `${Math.floor(minutes / 60)}h${minutes % 60 ? `${minutes % 60}m` : ""}`;
  }

  if (minutes > 0) {
    return `${minutes}m${seconds % 60 ? `${seconds % 60}s` : ""}`;
  }

  return `${seconds}s`;
}

/**
 * Formats a token count compactly (1.0M / 128K / 940).
 *
 * @param tokens the raw token count
 * @returns the short label
 */
export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`;
  }

  return String(tokens);
}
