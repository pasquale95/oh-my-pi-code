// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * One run of composer/transcript text: a `@`-mention token, or plain
 * prose between mentions.
 */
export interface MentionSegment {
  // The run's literal text.
  readonly text: string;
  // Whether this run is a mention token rather than prose.
  readonly isMention: boolean;
  // The decoded file reference without `@` or surrounding quotes, when `isMention` is true.
  readonly path?: string;
}

// The CLI's mention rules: what may precede `@`, and the punctuation it strips from an unquoted path.
export const MENTION_BOUNDARY = /[\s([{<"'`]/;
const LEADING_PUNCTUATION = /^[`"'([{<]+/;
const TRAILING_PUNCTUATION = /[)\]}>.,;:!?"'`]+$/;

/**
 * Formats a file reference as a CLI-compatible `@` mention. A path the CLI
 * would cut short unquoted, because it holds whitespace or `@` or starts or
 * ends with punctuation the CLI strips, is quoted so the CLI reads it whole.
 *
 * @param reference file path, optionally including a `:Lstart-Lend` suffix
 * @returns the `@` mention token
 */
export function formatMention(reference: string): string {
  // Quoted mentions keep their content exactly as written.
  const needsQuotes =
    /[\s@]/.test(reference) ||
    LEADING_PUNCTUATION.test(reference) ||
    TRAILING_PUNCTUATION.test(reference);

  return needsQuotes ? `@"${reference}"` : `@${reference}`;
}

/**
 * One `@`-mention matched at the start of a text run.
 */
interface MentionMatch {
  // The mention's literal text, including `@` and any quotes.
  readonly raw: string;
  // The decoded file reference without `@` or surrounding quotes.
  readonly path: string;
}

/**
 * Matches a `@`-mention at the start of `rest` with the CLI's rules. A
 * mention begins at the start of the text or after whitespace or an opening
 * bracket or quote, so the `@` in an email address is not one. Quoted forms
 * (`@"..."`, `@'...'`) keep their content; an unquoted form ends at
 * whitespace or another `@`, and its path drops the leading and trailing
 * punctuation the CLI strips; trailing punctuation stays prose.
 *
 * @param rest text that starts at the candidate `@`
 * @param previous the character before `rest`, or undefined at the start of the text
 * @returns the match, or undefined when `rest` does not start a mention
 */
export function matchMention(rest: string, previous?: string): MentionMatch | undefined {
  // A mention may only open the text or follow a boundary character.
  if (previous !== undefined && !MENTION_BOUNDARY.test(previous)) {
    return undefined;
  }
  const match = /^@(?:"([^"]+)"|'([^']+)'|([^\s@]+))/.exec(rest);
  if (!match) {
    return undefined;
  }

  // Quoted content is only trimmed, as the CLI does.
  const quoted = match[1] ?? match[2];
  if (quoted !== undefined) {
    const path = quoted.trim();

    return path ? { raw: match[0], path } : undefined;
  }

  // Trailing punctuation stays prose; leading punctuation stays inside the token text.
  const body = (match[3] ?? "").replace(TRAILING_PUNCTUATION, "");
  const path = body.replace(LEADING_PUNCTUATION, "");

  return path ? { raw: `@${body}`, path } : undefined;
}

/**
 * Strips the editor suffix (`#42` or `:L2-L4`) a mention may carry, leaving
 * the path whose existence can be checked on disk.
 *
 * @param reference the decoded mention reference
 * @returns the file path without its location suffix
 */
export function mentionFilePath(reference: string): string {
  return reference.replace(/(?:#\d+|:L\d+(?:-L\d+)?)$/, "");
}

/**
 * Splits text into mention and prose segments.
 *
 * Matches the CLI's file-mention syntax while decoding the underlying reference
 * once for transcript links, attachment cards, and duplicate checks. This
 * scan is purely lexical; it does not know about Markdown code.
 *
 * @param text the text to split
 * @returns the segments, in order, covering the whole input
 */
export function splitMentions(text: string): readonly MentionSegment[] {
  // Walk every `@` and keep plain prose segments between the mentions that match.
  const segments: MentionSegment[] = [];
  let cursor = 0;
  for (
    let at = text.indexOf("@");
    at !== -1;
    at = text.indexOf("@", cursor > at ? cursor : at + 1)
  ) {
    const match = matchMention(text.slice(at), text[at - 1]);
    if (!match) {
      continue;
    }
    if (at > cursor) {
      segments.push({ text: text.slice(cursor, at), isMention: false });
    }
    segments.push({ text: match.raw, isMention: true, path: match.path });
    cursor = at + match.raw.length;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), isMention: false });
  }

  return segments;
}
