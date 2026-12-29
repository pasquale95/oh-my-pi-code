// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/** A single-line label/value pair shown as metadata above the input. */
interface ApprovalMeta {
  // The label as omp reported it, without the trailing colon.
  readonly label: string;
  // The value as omp reported it, without the separating space.
  readonly value: string;
}

/** A multiline body shown in an expandable monospace block. */
interface ApprovalInput {
  // The label as omp reported it, without the trailing colon.
  readonly label: string;
  // The body as omp reported it, with indentation and blank lines preserved.
  readonly text: string;
}

/** The display sections of an approval title, with its input kept whole. */
export interface ApprovalTitleSections {
  // Heading line naming the tool and its policy.
  readonly toolLine: string;
  // Detail lines shown under the heading, if any.
  readonly detailLines: string[];
  // Single-line metadata shown above the input, if any.
  readonly metas: ApprovalMeta[];
  // The input kept whole for its own block, when present.
  readonly input?: ApprovalInput;
  // Lines appended after the input, such as a folder grant listing or
  // provider safety checks, shown below the block.
  readonly trailingLines: string[];
}

/** Input labels recognized only in the tool's own context. */
const INPUT_LABELS_BY_TOOL: Record<string, Record<string, true>> = {
  bash: { Command: true },
  eval: { Code: true, Source: true },
  write: { Content: true },
};
/** Metadata labels recognized only in the tool's own context. */
const META_LABELS_BY_TOOL: Record<string, Record<string, true>> = {
  eval: { Language: true },
  read: { Path: true },
  write: { Path: true },
  glob: { Path: true },
  grep: { Pattern: true, Path: true },
  "ast-grep": { Pattern: true, Path: true },
  "ast-edit": { Pattern: true, Replacement: true, Paths: true },
  debug: { Action: true, Program: true },
};
/**
 * Reads the tool name from an `Allow tool:` heading.
 *
 * @param toolLine the first line of the approval title
 * @returns the tool name, or `undefined` when the heading names no tool
 */
function toolNameOf(toolLine: string): string | undefined {
  const prefix = "Allow tool: ";
  return toolLine.startsWith(prefix) && toolLine.length > prefix.length
    ? toolLine.slice(prefix.length).trim()
    : undefined;
}

/**
 * Splits the body of an input label at a recognized suffix, so
 * folder listings and safety checks stay readable instead of becoming
 * part of the input.
 *
 * @param lines the lines following the input label
 * @param inline the value on the label line itself, if any
 * @returns the input text and the lines after the appended section
 */
function splitInputBody(
  lines: readonly string[],
  inline: string,
): { text: string; trailingLines: string[] } {
  // omp ends safety checks with a numbered list. A heading alone can be literal input.
  let boundary = lines.length;
  const checks = lines.lastIndexOf("Provider safety checks:");
  if (
    checks >= 0 &&
    checks + 1 < boundary &&
    lines.slice(checks + 1).every((line, index) => line.startsWith(`${index + 1}. `))
  ) {
    boundary = checks;
  }

  // Walk back over a terminal folder listing. A bare path is ambiguous without a summary.
  let cursor = boundary;
  if (/^  … \d+ more$/.test(lines[cursor - 1] ?? "")) {
    cursor--;
  }
  while (lines[cursor - 1]?.startsWith("  - ")) {
    cursor--;
  }
  if (
    /^Folder: .+ — \d+\+? (?:entry|entries)(?: \(\d+ folders?, \d+ files?\))?$/.test(
      lines[cursor - 1] ?? "",
    )
  ) {
    boundary = cursor - 1;
  }

  // Keep everything before the validated suffix together, including marker-like lines.
  const body = lines.slice(0, boundary);
  return {
    text: inline.length > 0 ? [inline, ...body].join("\n") : body.join("\n"),
    trailingLines: lines.slice(boundary),
  };
}

/**
 * Separates an approval title into its heading, details, metadata,
 * input and trailing lines. Markers are recognized only in the tool's
 * own context; `Arguments:` stays generic for MCP and other tools.
 * A recognized input label consumes every following line until an
 * appended section, so marker-like lines inside the body stay part of
 * the input; an empty input or an empty metadata value falls back to
 * the original text.
 *
 * @param title the title supplied with the approval request
 * @returns the display sections, preserving multiline input
 */
export function splitApprovalTitle(title: string): ApprovalTitleSections {
  const [toolLine = "", ...lines] = title.split("\n");
  const tool = toolNameOf(toolLine);
  const detailLines: string[] = [];
  const metas: ApprovalMeta[] = [];

  for (let index = 0; index < lines.length; index++) {
    const match = /^([A-Za-z][A-Za-z ]*):(.*)$/.exec(lines[index] ?? "");
    if (!match) {
      detailLines.push(lines[index] ?? "");
      continue;
    }
    const label = match[1] ?? "";
    const inline = (match[2] ?? "").replace(/^ /, "");
    const inputLabels = INPUT_LABELS_BY_TOOL[tool ?? ""] ?? {};
    const isGenericInput = label === "Arguments";
    if (inputLabels[label] === true || isGenericInput) {
      const { text, trailingLines } = splitInputBody(lines.slice(index + 1), inline);
      if (text.length === 0) {
        return { toolLine, detailLines: lines, metas: [], trailingLines: [] };
      }
      return { toolLine, detailLines, metas, input: { label, text }, trailingLines };
    }
    const metaLabels = META_LABELS_BY_TOOL[tool ?? ""] ?? {};
    if (metaLabels[label] === true) {
      if (inline.length === 0) {
        return { toolLine, detailLines: lines, metas: [], trailingLines: [] };
      }
      metas.push({ label, value: inline });
      continue;
    }
    detailLines.push(lines[index] ?? "");
  }
  return { toolLine, detailLines, metas, trailingLines: [] };
}
