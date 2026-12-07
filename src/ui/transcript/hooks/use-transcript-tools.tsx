// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useMemo, useRef, type ReactNode } from "react";
import type { ActiveToolSnapshot, PendingApproval } from "../../../protocol/host-state";
import type { ToolResultMessage } from "../../../protocol/omp";
import type { HostStore } from "../../state/store";
import { ApprovalList } from "../ApprovalList/ApprovalList";
import { correlateToolResults } from "../helpers/correlate-tool-results";
import { placeApprovals } from "../helpers/place-approvals";
import type { TranscriptSnapshot } from "./use-transcript-state";

/**
 * Conversation-wide tool indexes consumed by per-row resource selection.
 */
export interface TranscriptTools {
  // Completed results indexed by the tool call they answer.
  toolResults: ReadonlyMap<string, ToolResultMessage>;
  // Calls represented by assistant messages, including the live preview.
  renderedToolCallIds: ReadonlySet<string>;
  // Current executions indexed independently of text streaming.
  activeTools: ReadonlyMap<string, ActiveToolSnapshot>;
  // Stable approval controls for tool cards that have a visible target.
  toolApprovals: ReadonlyMap<string, ReactNode>;
  // Requests without a visible tool card, which must remain answerable.
  unattachedApprovals: readonly PendingApproval[];
}

/**
 * Cached controls and the immutable requests and store that produced them.
 */
interface CachedApproval {
  // Ordered requests rendered by this tool's approval controls.
  approvals: readonly PendingApproval[];
  // Controls reused while the requests and their destination store are unchanged.
  node: ReactNode;
  // Destination for explicit user answers, included in cache invalidation.
  store: HostStore;
}

/**
 * Builds tool indexes and preserves approval controls across unrelated updates.
 *
 * History indexes depend only on entries. Live tool identity depends only on call ids,
 * so another word cannot invalidate historical grouping or pending approval controls.
 *
 * @param snapshot the selected transcript fields containing history, live calls, executions, and requests
 * @param store the destination for explicit approval answers
 * @returns tool indexes, stable approval controls, and unmatched requests to render separately
 */
export function useTranscriptTools(
  snapshot: TranscriptSnapshot,
  store: HostStore,
): TranscriptTools {
  // Index completed history independently from live text and reasoning.
  const toolResults = useMemo(() => correlateToolResults(snapshot.entries), [snapshot.entries]);
  const historyToolCallIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of snapshot.entries) {
      if (entry.type === "message" && entry.message.role === "assistant") {
        for (const part of entry.message.content) {
          if (part.type === "toolCall") {
            ids.add(part.id);
          }
        }
      }
    }
    return ids;
  }, [snapshot.entries]);
  const streamingToolKey = JSON.stringify(
    snapshot.streamingMessage?.role === "assistant"
      ? snapshot.streamingMessage.content.flatMap((part) =>
          part.type === "toolCall" ? [part.id] : [],
        )
      : [],
  );
  const renderedToolCallIds = useMemo(
    () => new Set<string>([...historyToolCallIds, ...JSON.parse(streamingToolKey)]),
    [historyToolCallIds, streamingToolKey],
  );
  const activeTools = useMemo(
    () => new Map(snapshot.activeTools.map((tool) => [tool.toolCallId, tool])),
    [snapshot.activeTools],
  );

  // Place every request, retaining a standalone control when its tool is not visible.
  const placedApprovals = useMemo(
    () =>
      placeApprovals(
        snapshot.pendingApprovals,
        new Set([...renderedToolCallIds, ...toolResults.keys(), ...activeTools.keys()]),
      ),
    [snapshot.pendingApprovals, renderedToolCallIds, toolResults, activeTools],
  );
  const approvalCache = useRef(new Map<string, CachedApproval>());
  const toolApprovals = useMemo(() => {
    const next = new Map<string, CachedApproval>();
    for (const [id, approvals] of placedApprovals.grouped) {
      const previous = approvalCache.current.get(id);
      const unchanged =
        previous?.store === store &&
        previous.approvals.length === approvals.length &&
        approvals.every((approval, index) => approval === previous.approvals[index]);
      next.set(
        id,
        unchanged
          ? previous
          : {
              approvals,
              store,
              node: <ApprovalList key={id} approvals={approvals} store={store} />,
            },
      );
    }
    approvalCache.current = next;
    return new Map([...next].map(([id, value]) => [id, value.node]));
  }, [placedApprovals, store]);

  return {
    toolResults,
    renderedToolCallIds,
    activeTools,
    toolApprovals,
    unattachedApprovals: placedApprovals.unattached,
  };
}
