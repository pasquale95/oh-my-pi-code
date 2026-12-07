// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { OmpEvent } from "../protocol/omp";
import type { ActiveTool } from "./transcript-store";

/**
 * Approvals belong to omp: it decides whether a call is gated, and the
 * user decides how to answer. These upstream-derived fields identify the
 * request; the router only works out which tool card it refers to.
 */
export type SelectUiRequest = Pick<
  Extract<OmpEvent, { type: "extension_ui_request"; method: "select" }>,
  "id" | "title" | "options" | "timeout"
>;

/**
 * An approval request bound to the tool call it belongs to, if that could
 * be determined unambiguously.
 */
interface ApprovalAttachment {
  // Wire id of the approval request.
  readonly requestId: string;
  // Active tool call that owns the request, when correlation is unambiguous.
  readonly toolCallId?: string;
  // Tool name extracted from the request title, when available.
  readonly toolName?: string;
}

/**
 * Matches the first line of omp's approval title: `Allow tool: <name>`.
 * Unrecognized titles remain standalone requests rather than attaching
 * to a tool call.
 */
const APPROVAL_TITLE_PATTERN = /^Allow tool: (.+)$/;

/**
 * Maximum argument text length omp shows in an approval prompt before eliding it.
 */
const PROMPT_TRUNCATE_CHARS = 2000;

/**
 * True when a select request is a tool approval: the omp title shape, the
 * Deny answer last, and an approve answer ("Approve" or "Approve Once")
 * among the options. Extra grant and session choices are allowed.
 *
 * @param request the select request's title and option labels
 * @returns true if the request is a tool approval
 */
export function isApprovalRequest(request: Pick<SelectUiRequest, "title" | "options">): boolean {
  const { options } = request;

  return (
    parseToolName(request.title) !== undefined &&
    options.at(-1) === "Deny" &&
    (options.includes("Approve") || options.includes("Approve Once"))
  );
}

/**
 * Renders a string the way omp shows it in an approval prompt, so a tool
 * argument can be found in the title: whole when short, otherwise the first
 * characters plus an elision marker that records the cut length.
 *
 * @param value a tool argument
 * @returns the text omp puts in the prompt
 */
function promptText(value: string): string {
  if (value.length <= PROMPT_TRUNCATE_CHARS) {
    return value;
  }

  return `${value.slice(0, PROMPT_TRUNCATE_CHARS)}[…${value.length - PROMPT_TRUNCATE_CHARS}ch elided…]`;
}

/**
 * True when the value at a position of the detail text is a whole detail
 * value: it follows a `Label: ` at the start of its line, or it fills the
 * lines after a label-only line such as `Content:`. Text inside a longer
 * value, like the `ls` in `echo ls`, is not.
 *
 * @param details the title text after its first line
 * @param at where the value starts in the details
 * @returns true if a label introduces the value
 */
function followsLabel(details: string, at: number): boolean {
  const lineStart = at === 0 ? 0 : details.lastIndexOf("\n", at - 1) + 1;
  const prefix = details.slice(lineStart, at);
  if (prefix !== "") {
    return /^[^:\n]+: $/.test(prefix);
  }

  return lineStart > 1 && details[lineStart - 2] === ":";
}

/**
 * Counts the tool's string arguments that appear in the detail text as whole
 * detail values, each ending at a newline or the end of the title.
 *
 * @param details the title text after its first line
 * @param tool the running tool call
 * @returns how many distinct arguments of the tool the details show
 */
function shownArgCount(details: string, tool: ActiveTool): number {
  if (typeof tool.args !== "object" || tool.args === null) {
    return 0;
  }
  let count = 0;
  for (const value of Object.values(tool.args)) {
    if (typeof value !== "string" || value === "") {
      continue;
    }
    const text = promptText(value);
    for (let at = details.indexOf(text); at !== -1; at = details.indexOf(text, at + 1)) {
      const after = details[at + text.length] ?? "\n";
      if (after === "\n" && followsLabel(details, at)) {
        count += 1;
        break;
      }
    }
  }

  return count;
}

/**
 * Extracts the tool name from a frame title's first line.
 *
 * @param title the full multi-line select frame title
 * @returns the tool name, or undefined if the frame isn't an approval request
 */
function parseToolName(title: string): string | undefined {
  const firstLine = title.split("\n", 1)[0] ?? "";

  return APPROVAL_TITLE_PATTERN.exec(firstLine)?.[1];
}

/**
 * Correlates approval requests with their active tool calls without deciding
 * whether the calls may proceed. There is no decide() here: policy belongs to omp.
 */
export class ApprovalRouter {
  /**
   * Attaches a parsed approval request to exactly one pending tool call.
   *
   * @param request the parsed select frame
   * @param pending the tool calls started and not yet ended
   * @param claimed tool calls that other pending approvals already hold
   * @returns the attachment, unattached on any shape mismatch or ambiguity
   */
  attach(
    request: SelectUiRequest,
    pending: readonly ActiveTool[],
    claimed: ReadonlySet<string> = new Set(),
  ): ApprovalAttachment {
    // Only tool approvals are attachable.
    if (!isApprovalRequest(request)) {
      return {
        requestId: request.id,
      };
    }

    // The title's first line names the tool.
    const toolName = parseToolName(request.title);
    if (!toolName) {
      return {
        requestId: request.id,
      };
    }

    // Candidates are the running tools with that name that no other approval holds.
    let candidates = pending.filter(
      (tool) => tool.name === toolName && !claimed.has(tool.toolCallId),
    );

    // Several candidates: keep those that show the most of their arguments in the
    // title. A tool that shows none cannot own the request.
    if (candidates.length > 1) {
      const lineEnd = request.title.indexOf("\n");
      const details = lineEnd === -1 ? "" : request.title.slice(lineEnd + 1);
      const counts = candidates.map((tool) => shownArgCount(details, tool));
      const best = Math.max(...counts);
      candidates = best === 0 ? [] : candidates.filter((_, index) => counts[index] === best);
    }

    // Attach only when exactly one tool fits; otherwise the card stays standalone.
    return {
      requestId: request.id,
      toolName,
      ...(candidates.length === 1 ? { toolCallId: candidates[0]?.toolCallId } : {}),
    };
  }
}
