// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { OmpEvent } from "../protocol/omp";

/**
 * Approvals belong to omp: it decides whether a call is gated, and the
 * user decides how to answer. These upstream-derived fields identify the
 * request; the router only works out which tool card it refers to.
 */
export type SelectUiRequest = Pick<
  Extract<OmpEvent, { type: "extension_ui_request"; method: "select" }>,
  "id" | "title" | "options" | "timeout" | "approval" | "toolCallId" | "parentToolCallId"
>;

/**
 * An approval request bound to the tool call whose card shows it, when omp names one.
 */
interface ApprovalAttachment {
  // Wire id of the approval request.
  readonly requestId: string;
  // Tool call whose card shows the request.
  readonly toolCallId?: string;
  // Tool name extracted from the request title, when available.
  readonly toolName?: string;
}

/**
 * Matches the first line of omp's approval title: `Allow tool: <name>`.
 */
const APPROVAL_TITLE_PATTERN = /^Allow tool: (.+)$/;

/**
 * Extracts the tool name from a frame title's first line.
 *
 * @param title the full multi-line select frame title
 * @returns the tool name, or undefined if the title names no tool
 */
function parseToolName(title: string): string | undefined {
  const firstLine = title.split("\n", 1)[0] ?? "";

  return APPROVAL_TITLE_PATTERN.exec(firstLine)?.[1];
}

/**
 * Correlates approval requests with their tool calls without deciding
 * whether the calls may proceed. There is no decide() here: policy belongs to omp.
 */
export class ApprovalRouter {
  /**
   * Binds an approval request to the card of the tool call omp names in it.
   *
   * @param request the parsed select frame
   * @returns the attachment, unattached when omp names no tool call
   */
  attach(request: SelectUiRequest): ApprovalAttachment {
    // A call made from an eval cell or a bash command has no card of its own, so it shows on the enclosing call.
    const toolCallId = request.parentToolCallId ?? request.toolCallId;
    const toolName = parseToolName(request.title);

    return {
      requestId: request.id,
      ...(toolName === undefined ? {} : { toolName }),
      ...(toolCallId === undefined ? {} : { toolCallId }),
    };
  }
}
