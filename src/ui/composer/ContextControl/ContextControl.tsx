// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { Fragment, type ReactNode } from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { RpcSessionState } from "../../../protocol/omp";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";
import { ContextBreakdown } from "../ContextBreakdown/ContextBreakdown";
import { ContextMeter, type ContextUsage } from "../ContextMeter/ContextMeter";
import { ContextStatsPopover } from "../ContextStatsPopover/ContextStatsPopover";
import { SessionTotals } from "../SessionTotals/SessionTotals";
import { SubagentTotals } from "../SubagentTotals/SubagentTotals";

/**
 * What the context control shows, as plain values, so streamed tokens and
 * other workers' progress do not render it again. The main session is kept as
 * its state object, which changes only when omp reports new state; a subagent
 * supplies separate figures.
 */
interface ContextSelection {
  // Whether a subagent is on screen.
  readonly isSubagent: boolean;
  // Where omp compacts the conversation, in percent of its window; absent when it does not or has not said.
  readonly compactsAt: number | undefined;
  // Where omp starts to prepare the summary; absent when it prepares none.
  readonly preparesAt: number | undefined;
  // The main session's state, whose usage the meter shows.
  readonly session: RpcSessionState | undefined;
  // Live context figures the CLI reported for the subagent.
  readonly contextTokens: number | undefined;
  readonly contextWindow: number | undefined;
  // Total tokens of the subagent's last saved reply, used when no live figure exists.
  readonly savedTokens: number | undefined;
  // Run totals the CLI reported for the subagent.
  readonly tokens: number | undefined;
  readonly requests: number | undefined;
  readonly cost: number | undefined;
  readonly durationMs: number | undefined;
}

/**
 * Selects the context figures of the conversation on screen.
 *
 * @param snapshot the rendered host snapshot
 * @returns the main session's usage, or the open subagent's figures
 */
function selectContext(snapshot: HostSnapshot | undefined): ContextSelection {
  const view = snapshot?.subagentView;
  const id = view?.path.at(-1);
  const worker =
    id === undefined ? undefined : snapshot?.subagents.find((subagent) => subagent.id === id);
  const lastAssistant = view?.entries.findLast(
    (entry) => entry.type === "message" && entry.message.role === "assistant",
  );

  // A subagent has its own model and window, so the main session's positions do not apply to it.
  const boundaries = view
    ? worker?.compactionBoundaries
    : snapshot?.sessionState?.compactionBoundaries;

  return {
    isSubagent: view !== undefined,
    compactsAt: boundaries?.thresholdPercent,
    preparesAt: boundaries?.speculationPercent ?? undefined,
    session: view ? undefined : snapshot?.sessionState,
    contextTokens: worker?.contextTokens,
    contextWindow: worker?.contextWindow,
    savedTokens:
      lastAssistant?.type === "message" && lastAssistant.message.role === "assistant"
        ? lastAssistant.message.usage.totalTokens
        : undefined,
    tokens: worker?.tokens,
    requests: worker?.requests,
    cost: worker?.cost,
    durationMs: worker?.durationMs,
  };
}

/**
 * Reads a subagent's context usage from its live figure or its last saved reply.
 *
 * @param selection the selected subagent figures
 * @returns usage, or undefined when no window or token count was supplied
 */
function subagentUsage(selection: ContextSelection): ContextUsage | undefined {
  const tokens = selection.contextTokens ?? selection.savedTokens;
  const contextWindow = selection.contextWindow;
  if (tokens === undefined || !contextWindow) {
    return undefined;
  }

  return { tokens, contextWindow, percent: (tokens / contextWindow) * 100 };
}

/**
 * Keeps context-window usage of the conversation on screen and its statistics
 * popover together: the main session's, or the open subagent's with its own
 * run totals.
 *
 * @param store the store supplying the figures and session totals
 * @param isOpen whether the dock's shared popover state selects context statistics
 * @param onToggle toggles statistics while closing any other dock popover
 * @param onClose dismisses the statistics popover on Escape
 * @returns the context meter and its optional statistics popover without a layout wrapper
 */
export function ContextControl({
  store,
  isOpen,
  onToggle,
  onClose,
}: {
  store: HostStore;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}): ReactNode {
  // Keep the trigger and its data-loading view under one control boundary.
  const selection = useHostSelector(store, selectContext);
  const usage = selection.isSubagent ? subagentUsage(selection) : selection.session?.contextUsage;
  const { compactsAt, preparesAt, tokens, requests, cost, durationMs } = selection;
  const marks =
    compactsAt === undefined
      ? undefined
      : { thresholdPercent: compactsAt, speculationPercent: preparesAt ?? null };

  return (
    <>
      <ContextMeter usage={usage} marks={marks} isOpen={isOpen} onToggle={onToggle} />
      {isOpen ? (
        <ContextStatsPopover onClose={onClose}>
          {/* Another conversation loads its own figures instead of showing those of the last one. */}
          <Fragment key={selection.session?.sessionId ?? "subagent"}>
            {usage ? (
              <ContextBreakdown
                usage={usage}
                marks={marks}
                store={selection.isSubagent ? undefined : store}
              />
            ) : null}
            {selection.isSubagent ? (
              <SubagentTotals subagent={{ tokens, requests, cost, durationMs }} />
            ) : (
              <SessionTotals store={store} />
            )}
          </Fragment>
        </ContextStatsPopover>
      ) : null}
    </>
  );
}
