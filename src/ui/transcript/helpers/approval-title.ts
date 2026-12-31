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
  eval: { Code: true },
  write: { Content: true },
};
/** Metadata labels recognized only in the tool's own context. */
const META_LABELS_BY_TOOL: Record<string, Record<string, true>> = {
  eval: { Language: true },
  read: { Path: true },
  write: { Path: true },
  glob: { Path: true },
  grep: { Pattern: true, Path: true },
  ast_grep: { Pattern: true, Path: true },
  ast_edit: { Pattern: true, Replacement: true, Paths: true },
  debug: { Action: true, Program: true },
};
/** The start of a row omp writes itself: a label, or the count of further `ast_edit` operations. */
const ROW_START = /^(?:([A-Za-z][A-Za-z ]*):|\+\d+ more ops?$)/;

/**
 * Tells whether an input may hold more than the input itself: the folder an
 * approval would cover or the provider's safety checks, which omp adds after it,
 * or the rest of a path that imitates the input's label. The same words inside
 * the input match too, which only shows more of it.
 *
 * @param input the input of an approval
 * @returns whether the input must stay fully visible
 */
export function mustStayOpen({ label, text }: ApprovalInput): boolean {
  return /^(?:Folder: |Provider safety checks:)/m.test(text) || `\n${text}`.includes(`\n${label}:`);
}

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
 * `Arguments:` works for any tool, but only as its first detail. Once a recognized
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
    // After another detail, an `Arguments:` line can be the agent's own text, such as a search
    // pattern, and a block would hide the path below it.
    const isFirstDetail = rows.every(
      (row) => row.kind === "text" && /^(?:Origin|Reason):/.test(row.text),
    );
    if (inputLabels[label] === true || (label === "Arguments" && isFirstDetail)) {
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
      // A pattern or replacement can span lines, and runs until the next row omp writes.
      // Leave extra lines alone when no such row follows or an unknown label intervenes.
      let end = index + 1;
      while (end < lines.length && !ROW_START.test(lines[end] ?? "")) {
        end++;
      }
      const next = ROW_START.exec(lines[end] ?? "");
      if (end > index + 1 && next && (next[1] === undefined || metaLabels[next[1]] === true)) {
        const value = [inline, ...lines.slice(index + 1, end)].join("\n");
        rows.push({ kind: "meta", label, value });
        index = end - 1;
        continue;
      }
      rows.push({ kind: "meta", label, value: inline });
      continue;
    }
    rows.push({ kind: "text", text: lines[index] ?? "" });
  }
  return { toolLine, rows };
}
