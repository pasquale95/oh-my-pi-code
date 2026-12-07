// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import type { ComposerTrigger } from "./detect-trigger";
import { mentionFilePath, splitMentions } from "./highlight-mentions";
import { argumentHint, findCommand } from "./palette-items";

// The `/command` that starts the draft; omp reads everything after it as its arguments.
const LEADING_COMMAND = /^\s*\/(\S+)/;
// The first whole `/skill:name` word; omp runs a skill named inside other text, but only the first one.
const SKILL_TOKEN = /(?<!\S)\/(skill:[^\s/]+(?:\/[^\s/]+)?)(?!\S)/;
// A draft that is only a command, or a command and one argument, on a single line.
const COMMAND_LINE = /^\s*\/(\S+)(?:[ \t]+(\S+))?[ \t]*$/;
// An `owner/repo#123` issue or pull request reference, as the `#` palette inserts it.
export const ISSUE_REFERENCE = /(?<!\S)[\w.-]+\/[\w.-]+#\d+(?!\w)/g;

/** One run of composer text, either highlighted or plain. */
export interface HighlightSegment {
  // The run's literal text.
  readonly text: string;
  // Whether the run is painted as a highlight.
  readonly isHighlighted: boolean;
}

/**
 * Finds the one `/command` omp will run when the draft is sent: the command
 * that starts the draft, or else the first skill named inside the text.
 *
 * @param text the composer text
 * @param commands the commands omp offers
 * @returns the [start, end) span of the command, or undefined when omp runs none
 */
export function commandSpan(
  text: string,
  commands: readonly RpcAvailableSlashCommand[],
): [number, number] | undefined {
  // A draft that starts with `/` is a command and its arguments, so no skill is read from it.
  const isLeading = text.trimStart().startsWith("/");
  const match = (isLeading ? LEADING_COMMAND : SKILL_TOKEN).exec(text);
  if (!match) {
    return undefined;
  }

  // Only a known command counts, and inside other text only a skill runs.
  const command = findCommand(commands, match[1]!);
  if (!command || (!isLeading && command.source !== "skill")) {
    return undefined;
  }

  // The span starts at the `/` and ends with the name.
  const end = match.index + match[0].length;

  return [end - match[1]!.length - 1, end];
}

/**
 * Returns the argument shape to show after a draft that is only a command:
 * the command's own hint, or the usage of the subcommand named after it.
 *
 * @param text the composer text
 * @param commands the commands omp offers
 * @returns the hint, spaced to follow the text, or undefined when there is nothing to show
 */
export function commandHint(
  text: string,
  commands: readonly RpcAvailableSlashCommand[],
): string | undefined {
  // Only a draft that is a known command, with at most one argument, gets a hint.
  const match = COMMAND_LINE.exec(text);
  const command = match ? findCommand(commands, match[1]!) : undefined;
  if (!match || !command) {
    return undefined;
  }

  // A bare command shows its own shape; a named subcommand shows what it still needs.
  const hint =
    match[2] === undefined
      ? argumentHint(command)
      : command.subcommands?.find((subcommand) => subcommand.name === match[2])?.usage;
  if (!hint) {
    return undefined;
  }

  // The hint follows the text with exactly one space.
  return /\s$/.test(text) ? hint : ` ${hint}`;
}

/**
 * Splits the composer text into highlighted and plain runs. Confirmed file
 * mentions, the command omp will run and `owner/repo#123` references stay
 * highlighted; the open search trigger is highlighted only while it is open.
 *
 * @param text the composer text
 * @param confirmedPaths file paths the host confirmed exist
 * @param commands the commands omp offers
 * @param trigger the open search trigger, if any
 * @returns the runs, in order, covering the whole text
 */
export function composerHighlights(
  text: string,
  confirmedPaths: ReadonlySet<string>,
  commands: readonly RpcAvailableSlashCommand[],
  trigger: ComposerTrigger,
): readonly HighlightSegment[] {
  // Collect every highlighted [start, end) span, overlaps allowed.
  const spans: [number, number][] = [];
  let offset = 0;
  for (const segment of splitMentions(text)) {
    if (segment.isMention && confirmedPaths.has(mentionFilePath(segment.path ?? ""))) {
      spans.push([offset, offset + segment.text.length]);
    }
    offset += segment.text.length;
  }
  const command = commandSpan(text, commands);
  if (command) {
    spans.push(command);
  }
  for (const match of text.matchAll(ISSUE_REFERENCE)) {
    spans.push([match.index, match.index + match[0].length]);
  }
  // An argument trigger opens before its first character, where there is nothing to paint.
  if (trigger && trigger.end > trigger.start) {
    spans.push([trigger.start, trigger.end]);
  }

  // Merge overlapping or touching spans and fill the gaps with plain runs.
  spans.sort((a, b) => a[0] - b[0]);
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const [start, end] of spans) {
    if (end <= cursor) {
      continue;
    }
    const from = Math.max(start, cursor);
    const last = segments.at(-1);
    if (from === cursor && last?.isHighlighted) {
      segments[segments.length - 1] = {
        text: last.text + text.slice(from, end),
        isHighlighted: true,
      };
    } else {
      if (from > cursor) {
        segments.push({ text: text.slice(cursor, from), isHighlighted: false });
      }
      segments.push({ text: text.slice(from, end), isHighlighted: true });
    }
    cursor = end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), isHighlighted: false });
  }

  return segments;
}
