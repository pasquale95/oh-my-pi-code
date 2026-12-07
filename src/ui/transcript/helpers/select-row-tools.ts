// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";
import type { ActiveToolSnapshot, SubagentSnapshot } from "../../../protocol/host-state";
import type { ToolResultMessage, WireMessage } from "../../../protocol/omp";

/** Resources referenced by the tool calls rendered in one message row. */
export type RowTools = {
  readonly toolResults: ReadonlyMap<string, ToolResultMessage>;
  readonly toolApprovals: ReadonlyMap<string, ReactNode>;
  readonly activeTools: ReadonlyMap<string, ActiveToolSnapshot>;
  readonly subagents: readonly SubagentSnapshot[];
};

const EMPTY_ROW_TOOLS: RowTools = {
  toolResults: new Map(),
  toolApprovals: new Map(),
  activeTools: new Map(),
  subagents: [],
};

/**
 * Selects map entries for this row, retaining the previous map when their references match.
 *
 * @param toolIds tool calls rendered by the row
 * @param source all resources of one kind
 * @param previous the row's prior selection of these resources
 * @returns the matching subset, or the unchanged previous map
 */
function selectToolMap<T>(
  toolIds: ReadonlySet<string>,
  source: ReadonlyMap<string, T> | undefined,
  previous?: ReadonlyMap<string, T>,
): ReadonlyMap<string, T> {
  // Compare entry presence as well as values because an approval can explicitly be undefined.
  let selectedCount = 0;
  let unchanged = previous !== undefined;
  for (const id of toolIds) {
    if (source?.has(id)) {
      selectedCount++;
      if (!previous?.has(id) || previous.get(id) !== source.get(id)) {
        unchanged = false;
      }
    }
  }
  if (previous && unchanged && previous.size === selectedCount) {
    return previous;
  }

  // Allocate a subset only when this row's selected entries have changed.
  const selected = new Map<string, T>();
  for (const id of toolIds) {
    if (source?.has(id)) {
      selected.set(id, source.get(id) as T);
    }
  }

  return selected;
}

/**
 * Selects only a message row's tool resources and preserves unchanged selections by reference.
 *
 * @param message the assistant, standalone result, or tool-free message to inspect
 * @param toolResults all tool results keyed by call id
 * @param toolApprovals all pending approval controls keyed by call id
 * @param activeTools all active tool executions keyed by call id
 * @param subagents all workers in their display order
 * @param previous the row's prior selection, when available
 * @returns the row's tool resources, or the previous object when all selected references match
 */
export function selectRowTools(
  message: WireMessage,
  toolResults: ReadonlyMap<string, ToolResultMessage>,
  toolApprovals: ReadonlyMap<string, ReactNode> | undefined,
  activeTools: ReadonlyMap<string, ActiveToolSnapshot> | undefined,
  subagents: readonly SubagentSnapshot[],
  previous?: RowTools,
): RowTools {
  // Every tool call in the message can own resources and workers, not just the first one.
  const toolIds = new Set<string>();
  if (message.role === "assistant") {
    for (const part of message.content) {
      if (part.type === "toolCall") {
        toolIds.add(part.id);
      }
    }
  } else if (message.role === "toolResult") {
    toolIds.add(message.toolCallId);
  }

  // Plain messages cannot own tool resources, so skip subset allocation and worker scans.
  if (toolIds.size === 0) {
    return EMPTY_ROW_TOOLS;
  }

  // Keep each map stable independently when another resource kind changes.
  const selectedResults = selectToolMap(toolIds, toolResults, previous?.toolResults);
  const selectedApprovals = selectToolMap(toolIds, toolApprovals, previous?.toolApprovals);
  const selectedActive = selectToolMap(toolIds, activeTools, previous?.activeTools);

  // Compare only parent-matched workers, preserving their incoming order without copying unchanged lists.
  let workerCount = 0;
  let workersUnchanged = previous !== undefined;
  for (const subagent of subagents) {
    if (subagent.parentToolCallId !== undefined && toolIds.has(subagent.parentToolCallId)) {
      if (previous?.subagents[workerCount] !== subagent) {
        workersUnchanged = false;
      }
      workerCount++;
    }
  }
  const selectedWorkers =
    previous && workersUnchanged && previous.subagents.length === workerCount
      ? previous.subagents
      : subagents.filter(
          (subagent) =>
            subagent.parentToolCallId !== undefined && toolIds.has(subagent.parentToolCallId),
        );

  // A memoized row sees the exact same props when only unrelated resources changed.
  if (
    previous &&
    selectedResults === previous.toolResults &&
    selectedApprovals === previous.toolApprovals &&
    selectedActive === previous.activeTools &&
    selectedWorkers === previous.subagents
  ) {
    return previous;
  }

  return {
    toolResults: selectedResults,
    toolApprovals: selectedApprovals,
    activeTools: selectedActive,
    subagents: selectedWorkers,
  };
}
