// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  compareMatchScores,
  normalizeSearchQuery,
  scoreSearchText,
  type MatchScore,
} from "./match-score";

interface Candidate {
  // Workspace-relative path being scored.
  readonly path: string;
  // Match quality against the query.
  readonly score: MatchScore;
  // Whether the filename itself matched, not just the directory path.
  readonly filenameMatch: boolean;
  // Catalog position, breaking score ties stably.
  readonly order: number;
}

/**
 * Filters and ranks workspace-relative paths for an @-mention query.
 *
 * @param paths complete workspace-relative file catalog
 * @param query text typed after the active @
 * @param maxResults maximum number of visible matches
 * @returns matching paths ordered by match quality and filename relevance
 */
export function searchFiles(
  paths: readonly string[],
  query: string,
  maxResults: number,
): readonly string[] {
  // Preserve catalog order when the user has not narrowed the list.
  if (query.trim().length === 0) {
    return maxResults >= paths.length ? paths : paths.slice(0, maxResults);
  }

  // Score every path with normalized forward slashes before applying the display limit.
  const normalizedQuery = normalizeSearchQuery(query).replaceAll("\\", "/");
  const candidates: Candidate[] = [];
  for (const [order, path] of paths.entries()) {
    const searchPath = path.replaceAll("\\", "/").toLowerCase();
    const score = scoreSearchText(normalizedQuery, searchPath);
    if (!score) {
      continue;
    }

    const filenameStart = searchPath.lastIndexOf("/") + 1;
    const filenameScore = scoreSearchText(normalizedQuery, searchPath.slice(filenameStart));
    const scoreComparison = filenameScore ? compareMatchScores(filenameScore, score) : 1;
    candidates.push({
      path,
      score: filenameScore && scoreComparison < 0 ? filenameScore : score,
      filenameMatch: filenameScore !== undefined && scoreComparison <= 0,
      order,
    });
  }

  // Keep the best matches while preserving catalog order for ties.
  return candidates
    .sort(compareCandidates)
    .slice(0, maxResults)
    .map((candidate) => candidate.path);
}

/** Orders candidates by match quality, filename preference, and stable source order.
 *
 * @param left the first candidate to compare
 * @param right the second candidate to compare
 * @returns sort order for the candidates
 */
function compareCandidates(left: Candidate, right: Candidate): number {
  // Prefer exact and contiguous matches before filename relevance.
  const scoreComparison = compareMatchScores(left.score, right.score);
  if (scoreComparison !== 0) {
    return scoreComparison;
  }

  // Prefer a filename match when candidates have equal match quality.
  if (left.filenameMatch !== right.filenameMatch) {
    return left.filenameMatch ? -1 : 1;
  }

  return left.order - right.order;
}
