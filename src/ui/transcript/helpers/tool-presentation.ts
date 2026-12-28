// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";

/**
 * The heading and output treatment selected for a native tool card.
 */
interface ToolPresentation {
  // The visible heading for the tool card.
  readonly displayName: string;
  // The skill a read belongs to, when the tool reads a skill file.
  readonly skillName: string | undefined;
  // Whether the card starts expanded instead of collapsed.
  readonly defaultOpen: boolean;
  // Whether output renders as Markdown without an input section.
  readonly markdownOutput: boolean;
}

/**
 * Derives the specialized presentation for skill reads and waits.
 *
 * @param name the invoked tool name
 * @param args the original tool arguments
 * @param isError whether the final result represents an error
 * @returns the shared native card presentation
 */
export function toolPresentation(
  name: string,
  args: unknown,
  isError: boolean | undefined,
): ToolPresentation {
  // Skill reads fold their instructions and render their output as Markdown.
  const skillName = name === "read" ? skillNameFromArgs(args) : undefined;
  if (skillName !== undefined) {
    return {
      displayName: l10n.t("Skill"),
      skillName,
      defaultOpen: false,
      markdownOutput: true,
    };
  }

  // Wait keeps failures visible while the ordinary native tool presentation remains unchanged.
  return {
    displayName: name === "wait" ? "Wait" : name,
    skillName: undefined,
    defaultOpen: name === "wait" ? isError === true : true,
    markdownOutput: false,
  };
}

/**
 * Reads the one-line intent shown in a tool heading.
 *
 * @param args the original tool arguments
 * @param name the invoked tool name
 * @returns the trimmed label, or an empty string when the call has none
 */
export function toolIntent(args: unknown, name: string): string {
  if (typeof args !== "object" || args === null) {
    return "";
  }

  // Eval labels its calls with title instead of the shared i argument.
  const intent = name === "eval" && "title" in args ? args.title : "i" in args ? args.i : undefined;

  return typeof intent === "string" ? intent.trim() : "";
}

/**
 * Detects a skill read and extracts its owning skill name.
 *
 * @param args the original read arguments
 * @returns the skill name, including an empty name for a root skill URI, or undefined
 */
export function skillNameFromArgs(args: unknown): string | undefined {
  if (
    typeof args !== "object" ||
    args === null ||
    !("path" in args) ||
    typeof args.path !== "string"
  ) {
    return undefined;
  }

  const path = args.path;
  if (path.startsWith("skill://")) {
    return path.slice("skill://".length).split(/[/:]/)[0];
  }
  if (/(?:^|[/\\])SKILL\.md(?::|$)/.test(path)) {
    return path
      .replace(/[/\\]SKILL\.md(?::.*)?$/, "")
      .split(/[/\\]/)
      .at(-1);
  }

  return undefined;
}
