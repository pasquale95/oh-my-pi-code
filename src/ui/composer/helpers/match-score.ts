// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/** One ordered text-match quality and its subsequence gap count. */
export interface MatchScore {
  // Match quality: 0 exact, 1 prefix, 2 substring, 3 ordered subsequence.
  readonly kind: number;
  // Characters skipped inside the matched subsequence; fewer is tighter.
  readonly gaps: number;
}

/**
 * Normalizes user input before case-insensitive matching.
 *
 * @param query raw user search input
 * @returns lowercased query with whitespace collapsed
 */
export function normalizeSearchQuery(query: string): string {
  return query.trim().replaceAll(/\s+/g, " ").toLowerCase();
}

/**
 * Scores exact, prefix, substring, and ordered-subsequence text matches.
 *
 * @param query normalized user search input
 * @param text normalized candidate text
 * @returns the best match score, or undefined when characters are out of order
 */
export function scoreSearchText(query: string, text: string): MatchScore | undefined {
  // Return contiguous match tiers before considering gaps.
  if (text === query) {
    return { kind: 0, gaps: 0 };
  }
  if (text.startsWith(query)) {
    return { kind: 1, gaps: 0 };
  }
  if (text.includes(query)) {
    return { kind: 2, gaps: 0 };
  }

  // Repeated first characters can yield a tighter matching span.
  let bestGaps: number | undefined;
  for (
    let start = text.indexOf(query[0]!);
    start !== -1;
    start = text.indexOf(query[0]!, start + 1)
  ) {
    let position = start + 1;
    for (let index = 1; index < query.length; index += 1) {
      position = text.indexOf(query[index]!, position);
      if (position === -1) {
        break;
      }
      position += 1;
    }
    if (position === -1) {
      break;
    }

    bestGaps = Math.min(bestGaps ?? Infinity, position - start - query.length);
  }

  return bestGaps === undefined ? undefined : { kind: 3, gaps: bestGaps };
}

/**
 * Orders stronger search matches before weaker ones.
 *
 * @param left first match score
 * @param right second match score
 * @returns a negative number when left ranks first
 */
export function compareMatchScores(left: MatchScore, right: MatchScore): number {
  return left.kind - right.kind || left.gaps - right.gaps;
}
