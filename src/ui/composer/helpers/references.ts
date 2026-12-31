// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { markdownLanguage } from "@codemirror/lang-markdown";
import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import { mentionFilePath, splitMentions } from "./highlight-mentions";
import {
  argumentHint,
  findCommand,
  slashCommandIcon,
  slashCommandKind,
  type CommandKind,
} from "./palette-items";

// The `/command` that starts the draft; omp reads everything after it as its arguments.
const LEADING_COMMAND = /^\s*\/(\S+)/;
// The first whole `/skill:name` word; omp runs a skill named inside other text, but only the first one.
const SKILL_TOKEN = /(?<!\S)\/(skill:[^\s/]+(?:\/[^\s/]+)?)(?!\S)/;
// A draft that is only a command, or a command and one argument, on a single line.
const COMMAND_LINE = /^\s*\/(\S+)(?:[ \t]+(\S+))?[ \t]*$/;
// What may stand before an issue or pull request, besides the start of the text.
export const ISSUE_BOUNDARY = /[\s([{"']/;
// An issue or pull request: omp's `pr://123` and `issue://owner/repo/123`. Longer omp URLs, such as a
// pull request's diff, are not one. Neither is GitHub's `owner/repo#123`, because a line of a file,
// such as `src/app.ts#55`, is written the same way.
export const ISSUE_REFERENCE =
  /(?<![^\s([{"'])(pr|issue):\/\/(?:([\w-]+\/[\w.-]+)\/)?([1-9]\d*)(?![\w/?#])/g;
const FIRST_ISSUE_REFERENCE = new RegExp(ISSUE_REFERENCE.source);
// The parts of a draft that Markdown shows as code.
const CODE_NODES = new Set(["InlineCode", "FencedCode", "CodeBlock"]);

/** Something a message refers to, as the input and the sent message show it: an icon and a short name. */
export interface Reference {
  // What it refers to, which decides its icon's color.
  readonly kind: "file" | "pr" | "issue" | CommandKind;
  // The text as written, which omp receives.
  readonly source: string;
  // The short name shown in its place.
  readonly label: string;
  // Codicon shown before the name; a file shows its themed icon instead when there is one.
  readonly icon: string;
  // The file to open, with its line suffix.
  readonly path?: string;
  // The GitHub page to open; absent when the text does not name the repository.
  readonly href?: string;
}

/** A [from, to) span of the text. */
interface Span {
  // Start of the span.
  readonly from: number;
  // End of the span.
  readonly to: number;
}

/** A reference and the span of the text it stands for. */
export interface LocatedReference extends Span {
  // What the span refers to.
  readonly reference: Reference;
}

/**
 * Returns the last part of a path, which is the name people know a file by.
 *
 * @param path the file or folder path
 * @returns the name without its folders
 */
function baseName(path: string): string {
  return /[^/\\]+(?=[/\\]*$)/.exec(path)?.[0] ?? path;
}

/**
 * Describes a file reference by its name and lines. A file that shares its
 * name with another file of the same message keeps its full path.
 *
 * @param source the text as written
 * @param path the decoded path, optionally with a `#12` or `:L2-L4` suffix
 * @param files every file the message refers to
 * @returns the file reference
 */
export function fileReference(source: string, path: string, files: Iterable<string>): Reference {
  // Only another file with the same name makes the short one ambiguous.
  const file = mentionFilePath(path);
  const name = baseName(file);
  const isShared = [...files].some((other) => other !== file && baseName(other) === name);

  // Lines read as an editor shows them: `:2-4`, or `:2` for one line.
  const [start, end] = path.slice(file.length).match(/\d+/g) ?? [];
  const lines = start ? `:${start}${end && end !== start ? `-${end}` : ""}` : "";

  return { kind: "file", source, label: `${isShared ? file : name}${lines}`, icon: "file", path };
}

/**
 * Describes an issue or pull request reference. Nothing is looked up, because
 * `pr://` and `issue://` say what they are.
 *
 * @param source text that is one whole `ISSUE_REFERENCE`
 * @returns the reference
 */
export function issueReference(source: string): Reference {
  const [, scheme, repo, number] = FIRST_ISSUE_REFERENCE.exec(source)!;
  const isPull = scheme === "pr";

  // Without a repository in the text there is no page to open.
  return {
    kind: isPull ? "pr" : "issue",
    source,
    label: repo ? `${baseName(repo)} #${number}` : `#${number}`,
    icon: isPull ? "git-pull-request" : "issues",
    href: repo ? `https://github.com/${repo}/${isPull ? "pull" : "issues"}/${number}` : undefined,
  };
}

/**
 * Finds the one `/command` omp will run when the draft is sent: the command
 * that starts the draft, or else the first skill named inside the text.
 *
 * @param text the composer text
 * @param commands the commands omp offers
 * @returns the command's place and look, or undefined when omp runs none
 */
export function commandReference(
  text: string,
  commands: readonly RpcAvailableSlashCommand[],
): LocatedReference | undefined {
  // A draft that starts with `/` is a command and its arguments, so no skill is read from it.
  const isLeading = text.trimStart().startsWith("/");
  const match = (isLeading ? LEADING_COMMAND : SKILL_TOKEN).exec(text);
  if (!match) {
    return undefined;
  }

  // Only a known command counts, and inside other text only a skill runs.
  const name = match[1]!;
  const command = findCommand(commands, name);
  if (!command || (!isLeading && command.source !== "skill")) {
    return undefined;
  }

  // The span starts at the `/` and ends with the name.
  const to = match.index + match[0].length;

  return {
    from: to - name.length - 1,
    to,
    reference: {
      kind: slashCommandKind(command.source),
      source: `/${name}`,
      label: name.replace(/^skill:/, ""),
      icon: slashCommandIcon(command.source),
    },
  };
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
 * Lists the parts of the composer text that a sent message shows as code.
 *
 * @param text the composer text
 * @returns the spans
 */
function codeSpans(text: string): readonly Span[] {
  const spans: Span[] = [];
  markdownLanguage.parser.parse(text).iterate({
    enter: ({ name, from, to }) => {
      if (CODE_NODES.has(name)) {
        spans.push({ from, to });
      }
    },
  });

  return spans;
}

/**
 * Tells whether two spans share a character.
 *
 * @param a one span
 * @param b the other span
 * @returns true when they overlap
 */
function overlaps(a: Span, b: Span): boolean {
  return a.from < b.to && b.from < a.to;
}

/**
 * Finds everything the composer text refers to: confirmed files, issues and
 * pull requests, and the command omp will run. Files, issues and pull requests
 * in code stay text, as in the sent message; omp runs a skill even there.
 *
 * @param text the composer text
 * @param confirmedPaths file paths the host confirmed exist
 * @param commands the commands omp offers
 * @returns the references in text order; they never overlap
 */
export function findReferences(
  text: string,
  confirmedPaths: ReadonlySet<string>,
  commands: readonly RpcAvailableSlashCommand[],
): readonly LocatedReference[] {
  // Files count only once the host confirmed them.
  const found: LocatedReference[] = [];
  let offset = 0;
  for (const { text: source, path } of splitMentions(text)) {
    const to = offset + source.length;
    if (path !== undefined && confirmedPaths.has(mentionFilePath(path))) {
      found.push({ from: offset, to, reference: fileReference(source, path, confirmedPaths) });
    }
    offset = to;
  }

  // The other kinds are recognized by their text alone, so a quoted path can hold something like one.
  const command = commandReference(text, commands);
  const others = command ? [command] : [];
  for (const { index, 0: source } of text.matchAll(ISSUE_REFERENCE)) {
    others.push({ from: index, to: index + source.length, reference: issueReference(source) });
  }
  const files = [...found];
  found.push(...others.filter((other) => !files.some((file) => overlaps(file, other))));
  if (found.length === 0) {
    return found;
  }

  // Only a draft that refers to something is parsed for code.
  const code = codeSpans(text);

  return found
    .filter((span) => span === command || !code.some((part) => overlaps(part, span)))
    .sort((a, b) => a.from - b.from);
}
