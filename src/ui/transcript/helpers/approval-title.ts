// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

type ApprovalRow =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "meta"; readonly label: string; readonly value: string };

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
  // Ordered text and metadata rows shown under the heading.
  readonly rows: ApprovalRow[];
  // The input kept whole for its own block, when present.
  readonly input?: ApprovalInput;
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
  glob: { Pattern: true, Path: true },
  grep: { Pattern: true, Path: true },
  ast_grep: { Pattern: true, Path: true },
  ast_edit: { Pattern: true, Replacement: true, Paths: true },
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
 * Separates an approval title into its heading, ordered rows and input.
 * Markers are recognized only in the tool's own context;
 * `Arguments:` stays generic for MCP and other tools. Once a recognized
 * input marker is found, every following line — including marker-like
 * lines — is kept verbatim as the input; an empty input or an empty
 * metadata value falls back to the original text.
 *
 * @param title the title supplied with the approval request
 * @returns the display sections, preserving multiline input
 */
export function splitApprovalTitle(title: string): ApprovalTitleSections {
  const [toolLine = "", ...lines] = title.split(/\r?\n/);
  const tool = toolNameOf(toolLine);
  const rows: ApprovalRow[] = [];

  for (let index = 0; index < lines.length; index++) {
    const match = /^([A-Za-z][A-Za-z ]*):(.*)$/.exec(lines[index] ?? "");
    if (!match) {
      rows.push({ kind: "text", text: lines[index] ?? "" });
      continue;
    }
    const label = match[1] ?? "";
    const inline = (match[2] ?? "").replace(/^ /, "");
    const inputLabels = INPUT_LABELS_BY_TOOL[tool ?? ""] ?? {};
    if (inputLabels[label] === true || label === "Arguments") {
      const rest = lines.slice(index + 1);
      const text = inline.length > 0 ? [inline, ...rest].join("\n") : rest.join("\n");
      if (text.length === 0) {
        return {
          toolLine,
          rows: lines.map((text): ApprovalRow => ({ kind: "text", text })),
        };
      }
      return { toolLine, rows, input: { label, text } };
    }
    const metaLabels = META_LABELS_BY_TOOL[tool ?? ""] ?? {};
    if (metaLabels[label] === true) {
      if (inline.length === 0) {
        return { toolLine, rows: lines.map((text): ApprovalRow => ({ kind: "text", text })) };
      }
      // Native grep places the search path after a possibly multiline pattern.
      // Leave extra lines alone when another label intervenes or the path is absent.
      if (tool === "grep" && label === "Pattern") {
        let end = index + 1;
        while (end < lines.length && !/^[A-Za-z][A-Za-z ]*:/.test(lines[end] ?? "")) {
          end++;
        }
        if (end > index + 1 && lines[end]?.startsWith("Path:")) {
          const value = [inline, ...lines.slice(index + 1, end)].join("\n");
          rows.push({ kind: "meta", label, value });
          index = end - 1;
          continue;
        }
      }
      rows.push({ kind: "meta", label, value: inline });
      continue;
    }
    rows.push({ kind: "text", text: lines[index] ?? "" });
  }
  return { toolLine, rows };
}
