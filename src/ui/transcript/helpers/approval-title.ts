// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/** The display sections of an approval title, with its bash command kept whole. */
export interface ApprovalTitleSections {
  // Heading line naming the tool and its policy.
  readonly toolLine: string;
  // Detail lines shown under the heading, if any.
  readonly detailLines: string[];
  // The bash command kept whole for its own code block, when present.
  readonly command?: string;
}

/**
 * Separates an approval title into its heading, details and bash command.
 *
 * @param title the title supplied with the approval request
 * @returns the display sections, preserving multiline commands
 */
export function splitApprovalTitle(title: string): ApprovalTitleSections {
  // Bash commands occupy the remainder of the title; other details stay verbatim.
  const [toolLine = "", ...detailLines] = title.split("\n");
  const commandIndex =
    toolLine === "Allow tool: bash"
      ? detailLines.findIndex((line) => line.startsWith("Command:"))
      : -1;
  if (commandIndex < 0) {
    return { toolLine, detailLines };
  }

  return {
    toolLine,
    detailLines: detailLines.slice(0, commandIndex),
    command: detailLines
      .slice(commandIndex)
      .join("\n")
      .replace(/^Command: ?/, ""),
  };
}
