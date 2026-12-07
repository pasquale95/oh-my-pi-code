// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { MENTION_BOUNDARY } from "./highlight-mentions";

// An `@` opens the palette where the CLI would also start a mention.
const ACTIVE_MENTION = new RegExp(`(?:^|${MENTION_BOUNDARY.source})@(\\S*)$`);
// A `/` opens the palette at the start of the text or after whitespace, never inside a path.
const ACTIVE_SLASH = /(?:^|\s)\/([^\s/]*)$/;
// The first word after the command that starts the draft, while the cursor is still on its line.
const ACTIVE_ARGUMENT = /^\s*\/(\S+)[ \t]+(\S*)$/;

/**
 * An autocomplete trigger currently active at the cursor, with the query
 * typed so far and the [start, end) span it occupies in the text.
 */
export type ComposerTrigger =
  | { kind: "mention"; query: string; start: number; end: number }
  // `isSkillOnly` is set when text precedes the `/`, where omp runs skills but no other command.
  | { kind: "slash"; query: string; start: number; end: number; isSkillOnly: boolean }
  // The first argument of `command`, the command that starts the draft.
  | { kind: "argument"; command: string; query: string; start: number; end: number }
  | { kind: "model"; query: string; start: number; end: number }
  | { kind: "issue"; query: string; start: number; end: number }
  | undefined;

/**
 * Scans backward from cursor for an active @, /, $ or # trigger, or the first
 * argument of a command. A trigger closes when its token gains whitespace.
 * /, # and @ must start the text or follow whitespace (so a path or an email
 * address never opens a palette; @ also accepts an opening bracket or quote);
 * $ can appear anywhere.
 *
 * @param text the full composer text
 * @param cursor the cursor position within text
 * @returns active trigger, or undefined
 */
export function detectTrigger(text: string, cursor: number): ComposerTrigger {
  const upToCursor = text.slice(0, cursor);

  const argument = activeArgument(upToCursor);
  const mention = activeMention(upToCursor);
  const slash = activeSlash(upToCursor);
  const model = activeModel(upToCursor);
  const issue = activeIssue(upToCursor);

  // Two triggers can be open at once (e.g. "@dir $mod"); the one that starts
  // latest is the one the cursor is actually in, so it wins. On a tie the later
  // entry wins, so an argument that is itself a mention or model stays one.
  return [argument, mention, slash, model, issue].reduce<
    Exclude<ComposerTrigger, undefined> | undefined
  >(
    (active, candidate) =>
      !candidate || (active && active.start > candidate.start) ? active : candidate,
    undefined,
  );
}

/**
 * Finds an active `@mention` before the cursor. The `@` must start the text
 * or follow whitespace or an opening bracket or quote, as in the CLI, and the
 * query must contain no whitespace or the mention is considered closed.
 *
 * @param upToCursor the text up to the cursor
 * @returns the mention trigger, or undefined if none is active
 */
function activeMention(upToCursor: string): Exclude<ComposerTrigger, undefined> | undefined {
  // The trailing whitespace-free word must itself begin with `@`.
  const match = ACTIVE_MENTION.exec(upToCursor);
  if (!match) {
    return undefined;
  }
  const query = match[1]!;

  return {
    kind: "mention",
    query,
    start: upToCursor.length - query.length - 1,
    end: upToCursor.length,
  };
}

/**
 * Finds an active `/slash` trigger, valid only when the `/` starts the text
 * or follows whitespace and the query contains no whitespace or `/`. As in
 * the CLI, only the first word of the draft can be a command: a later `/`
 * names a skill, and nothing when the draft is itself a command.
 *
 * @param upToCursor the text up to the cursor
 * @returns the slash trigger, or undefined if none is active
 */
function activeSlash(upToCursor: string): Exclude<ComposerTrigger, undefined> | undefined {
  // The trailing word must start with `/` at a word boundary.
  const match = ACTIVE_SLASH.exec(upToCursor);
  if (!match) {
    return undefined;
  }
  const query = match[1]!;
  const start = upToCursor.length - query.length - 1;

  // Text after a leading command is its arguments, so a `/` there opens nothing.
  const isSkillOnly = upToCursor.slice(0, start).trim() !== "";
  if (isSkillOnly && upToCursor.trimStart().startsWith("/")) {
    return undefined;
  }

  return { kind: "slash", query, start, end: upToCursor.length, isSkillOnly };
}

/**
 * Finds the first argument of the command that starts the draft, open from
 * the space after the command name until the argument gains whitespace.
 *
 * @param upToCursor the text up to the cursor
 * @returns the argument trigger, or undefined if none is active
 */
function activeArgument(upToCursor: string): Exclude<ComposerTrigger, undefined> | undefined {
  // The cursor must sit in the first word after the leading command name.
  const match = ACTIVE_ARGUMENT.exec(upToCursor);
  if (!match) {
    return undefined;
  }
  const query = match[2]!;

  // The span starts after the space, so it is empty until the argument is typed.
  return {
    kind: "argument",
    command: match[1]!,
    query,
    start: upToCursor.length - query.length,
    end: upToCursor.length,
  };
}

/**
 * Finds an active `$model` selector before the cursor.
 *
 * @param upToCursor the text preceding the cursor
 * @returns the active model trigger, or undefined
 */
function activeModel(upToCursor: string): Exclude<ComposerTrigger, undefined> | undefined {
  const lastDollar = upToCursor.lastIndexOf("$");
  if (lastDollar === -1) {
    return undefined;
  }
  const query = upToCursor.slice(lastDollar + 1);
  if (/\s/.test(query)) {
    return undefined;
  }

  return { kind: "model", query, start: lastDollar, end: upToCursor.length };
}

/**
 * Finds an active `#issue` selector before the cursor; a `#` inside a word such as `C#` is not one.
 *
 * @param upToCursor the text preceding the cursor
 * @returns the active issue trigger, or undefined
 */
function activeIssue(upToCursor: string): Exclude<ComposerTrigger, undefined> | undefined {
  const lastHash = upToCursor.lastIndexOf("#");
  if (lastHash === -1 || (lastHash > 0 && !/\s/.test(upToCursor[lastHash - 1]!))) {
    return undefined;
  }
  const query = upToCursor.slice(lastHash + 1);
  if (/\s/.test(query)) {
    return undefined;
  }

  return { kind: "issue", query, start: lastHash, end: upToCursor.length };
}

/** The text after a completion is applied, with the cursor resting at its end. */
export interface TriggerReplacement {
  // The draft's full text after applying the completion.
  readonly text: string;
  // Where the caret rests once the completion is applied.
  readonly cursor: number;
}

/**
 * Applies a picked completion, replacing its trigger span (including leading
 * @, /, $ or #) with `replacement`, and returns new text and cursor.
 *
 * @param text the full composer text
 * @param trigger the active trigger span
 * @param replacement the completion text
 * @returns the updated text and cursor position
 */
export function applyTrigger(
  text: string,
  trigger: Exclude<ComposerTrigger, undefined>,
  replacement: string,
): TriggerReplacement {
  const before = text.slice(0, trigger.start);
  const after = text.slice(trigger.end);
  const newText = `${before}${replacement}${after}`;

  return { text: newText, cursor: before.length + replacement.length };
}
