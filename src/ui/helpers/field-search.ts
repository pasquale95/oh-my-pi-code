// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Removes separators while retaining letters and numbers within one search field or term.
 *
 * @param text a searchable field or a query term
 * @returns case-insensitive text with separators removed
 */
function normalizeFieldText(text: string): string {
  // Keep contiguous identity characters without requiring spaces or punctuation.
  return text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");
}

/**
 * Matches a term made by joining whole words of one field in any order, such as
 * "solgpt" for "GPT Sol". A word may be used more than once, which keeps the check
 * linear in the term length times the word count, however long the field is.
 *
 * @param term separator-free query term
 * @param field one searchable field
 * @returns whether the field's words can be joined into the term
 */
function matchesReorderedWords(term: string, field: string): boolean {
  // Only words that occur somewhere in the term can be part of it.
  const words = [...new Set(field.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter((word) =>
    term.includes(word),
  );

  // reachable[i] tells whether the first i characters of the term are made of whole words.
  const reachable = Array.from({ length: term.length + 1 }, (_, index) => index === 0);
  for (let offset = 0; offset < term.length; offset += 1) {
    if (!reachable[offset]) {
      continue;
    }
    for (const word of words) {
      if (term.startsWith(word, offset)) {
        reachable[offset + word.length] = true;
      }
    }
  }

  return reachable[term.length] === true;
}

/**
 * Scores separator-insensitive query terms against an item's individual text fields.
 *
 * @param terms normalized search terms
 * @param fields the item's searchable fields
 * @returns the combined match rank, or undefined when any term is absent
 */
function scoreFields(terms: readonly string[], fields: readonly string[]): number | undefined {
  // Each term must stay inside one field; explicit spaces separate independent terms.
  const normalizedFields = fields.map(normalizeFieldText);
  // One reordered term must cost more than all ordered terms combined.
  const reorderedRank = terms.length * 2 + 1;
  let rank = 0;

  // Prefer exact terms, then prefixes, then substrings, without accepting scattered letters.
  for (const term of terms) {
    let best = Infinity;
    for (const field of normalizedFields) {
      if (field === term) {
        best = 0;
        break;
      }
      if (field.startsWith(term)) {
        best = Math.min(best, 1);
      } else if (field.includes(term)) {
        best = Math.min(best, 2);
      }
    }
    // Whole-word permutations are a fallback, never a competitor to ordered matches.
    if (best === Infinity && fields.some((field) => matchesReorderedWords(term, field))) {
      best = reorderedRank;
    }
    if (best === Infinity) {
      return undefined;
    }
    rank += best;
  }

  return rank;
}

/**
 * Filters items by separator-insensitive terms in any field order, ranking exact
 * matches, prefixes, and substrings before reordered whole words. Scattered letters
 * never match, so long fields do not match almost any query.
 *
 * @param items entries to search
 * @param query typed search query
 * @param fieldsOf returns an entry's searchable fields
 * @returns matching entries in ranked, stable order
 */
export function searchByFields<T>(
  items: readonly T[],
  query: string,
  fieldsOf: (item: T) => readonly string[],
): readonly T[] {
  // A blank query keeps the list as it is.
  const words = query.trim().toLowerCase().split(/\s+/);
  if (!words[0]) {
    return items;
  }

  // Split explicit terms before folding separators so one term never crosses fields.
  const terms = words.map(normalizeFieldText).filter(Boolean);
  if (terms.length === 0) {
    return [];
  }

  // Rank matches, keeping equal ranks in their original order.
  return items
    .map((item, index) => ({ item, index, score: scoreFields(terms, fieldsOf(item)) }))
    .filter(
      (result): result is { item: T; index: number; score: number } => result.score !== undefined,
    )
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map((result) => result.item);
}
