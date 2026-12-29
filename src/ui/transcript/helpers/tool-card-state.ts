// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { SubagentSnapshot } from "../../../protocol/host-state";
import { isJobLost, isJobRunning } from "./background-jobs";
import { toText } from "./tool-text";

/**
 * The lifecycle states presented by a transcript tool card.
 */
type ToolCardState = "running" | "error" | "interrupted" | "success" | "waiting" | "pending";
type ExecutionState = "running" | "pending" | "interrupted";

/**
 * Resolves the lifecycle state displayed by a tool card.
 *
 * @param name the invoked tool name
 * @param result the final tool result, when available
 * @param isError whether the result represents an error
 * @param attention whether the call needs attention
 * @param awaitingApproval whether approval is blocking the call
 * @param taskSubagents the Task workers already matched to this call
 * @param executionState the lifecycle state before a result is available
 * @returns the state with active Task workers taking precedence over the launch result
 */
export function toolCardState(
  name: string,
  result: unknown,
  isError: boolean | undefined,
  attention: boolean | undefined,
  awaitingApproval: boolean,
  taskSubagents: readonly SubagentSnapshot[],
  executionState: ExecutionState,
): ToolCardState {
  // Task workers outlive their launch result, so live and terminal worker states win first.
  let hasFailedWorker = false;
  let hasAbortedWorker = false;
  for (const worker of taskSubagents) {
    if (worker.status === "running") {
      return "running";
    }
    if (worker.status === "failed") {
      hasFailedWorker = true;
    }
    if (worker.status === "aborted") {
      hasAbortedWorker = true;
    }
  }
  if (hasFailedWorker) {
    return "error";
  }
  if (hasAbortedWorker) {
    return "interrupted";
  }

  // A command in the background returned early: its job runs on, also after its turn.
  if (name !== "task" && isJobRunning(result)) {
    return "running";
  }
  if (name !== "task" && isJobLost(result)) {
    return "pending";
  }

  // A final call result is authoritative once no linked worker overrides it.
  if (result !== undefined) {
    return isError ? "error" : "success";
  }

  // Requests waiting for a person take precedence over the transport lifecycle.
  if (awaitingApproval || attention || (name === "ask" && executionState === "running")) {
    return "waiting";
  }

  return executionState;
}

/**
 * Converts a lifecycle state into the label shown beside a tool card.
 *
 * @param state the resolved card lifecycle state
 * @param name the invoked tool name
 * @returns the user-visible lifecycle label
 */
export function toolCardStatus(state: ToolCardState, name: string): string {
  switch (state) {
    case "error":
      return l10n.t("Failed");
    case "success":
      return l10n.t("Completed");
    case "waiting":
      return name === "ask" ? l10n.t("Waiting for answers") : l10n.t("Awaiting approval");
    case "running":
      return l10n.t("Running");
    case "pending":
      return l10n.t("Pending");
    case "interrupted":
      return l10n.t("Interrupted");
  }
}

/**
 * Checks whether a pending approval should replace the tool's regular body.
 *
 * @param approval the approval content rendered for the call
 * @param result the final tool result, when available
 * @returns true when approval is pending before any result exists
 */
export function isAwaitingApproval(approval: unknown, result: unknown): boolean {
  return approval != null && result === undefined;
}

/**
 * Identifies the exact persisted error emitted when a user denies a tool call.
 *
 * @param content the normalized tool result content
 * @param isError whether the tool result is an error
 * @param name the denied tool's invoked name
 * @returns true when the result is the wrapper's exact denial message
 */
export function isToolCallDenied(
  content: unknown,
  isError: boolean | undefined,
  name: string,
): boolean {
  // omp persists denials as this exact error text rather than a structured denial field.
  return isError === true && toText(content) === `Tool call denied by user: ${name}`;
}
