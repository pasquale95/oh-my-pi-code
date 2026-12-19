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
  | "id"
  | "title"
  | "options"
  | "timeout"
  | "approval"
  | "toolCallId"
  | "parentToolCallId"
  | "planFilePath"
>;

/**
 * An approval request bound to the tool call whose card shows it, when omp names one.
 */
interface ApprovalAttachment {
  // Wire id of the approval request.
  readonly requestId: string;
  // Tool call whose card shows the request.
  readonly toolCallId?: string;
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
    const toolCallId = request.parentToolCallId || request.toolCallId || undefined;

    return {
      requestId: request.id,
      ...(toolCallId === undefined ? {} : { toolCallId }),
    };
  }
}
