// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { formatDuration, formatNumber } from "@oh-my-pi/pi-utils/format";
import * as l10n from "@vscode/l10n";
import type { CompletedAssistantMessage, MessageEntry, WireUsage } from "../../../protocol/omp";
import type { TranscriptTurn } from "./group-transcript-turns";

/** The counters omp reports for one reply, which reach the view unchecked. */
type ReportedUsage = Partial<WireUsage> & {
  // Tokens the provider spent on its own around the reply.
  readonly orchestration?: { readonly input?: number; readonly output?: number };
};

/**
 * Sums up what each run of the agent took, by omp's own rule: every reply up to the one that does
 * not stop for a tool counts, and cached tokens stay out. A run whose start is not in the
 * transcript has no summary, because its sums would be too low.
 *
 * @param turns the turns of the transcript
 * @returns the summary, such as "1m39s · 5.1K tok · $0.09 this turn", by the entry that ends the run
 */
export function turnUsages(turns: readonly TranscriptTurn[]): ReadonlyMap<MessageEntry, string> {
  const summaries = new Map<MessageEntry, string>();
  for (const { prompt, rows } of turns) {
    let isWhole = prompt !== undefined;
    let startedAt = prompt?.message.timestamp;
    let tokens = 0;
    let cost = 0;
    for (const row of rows) {
      if (row.kind !== "message" || row.entry.message.role !== "assistant") {
        continue;
      }

      // Add this reply to its run.
      const reply: CompletedAssistantMessage = row.entry.message;
      const usage: ReportedUsage | undefined = reply.usage;
      tokens +=
        (usage?.input ?? 0) +
        (usage?.cacheWrite ?? 0) +
        (usage?.output ?? 0) +
        (usage?.orchestration?.input ?? 0) +
        (usage?.orchestration?.output ?? 0);
      cost += usage?.cost?.total ?? 0;
      if (reply.stopReason === "toolUse") {
        continue;
      }

      // The run ends here. The prompt times only the first run it started.
      const elapsed =
        startedAt !== undefined && reply.completedAt !== undefined
          ? reply.completedAt - startedAt
          : 0;
      if (isWhole && (tokens > 0 || cost > 0)) {
        summaries.set(row.entry, summaryText(elapsed, tokens, cost));
      }
      isWhole = true;
      startedAt = undefined;
      tokens = 0;
      cost = 0;
    }
  }

  return summaries;
}

/**
 * Spells a run's totals, leaving out an unknown time and a cost of zero.
 *
 * @param elapsed the time in milliseconds, zero or less when unknown
 * @param tokens the tokens the run used
 * @param cost the cost in dollars
 * @returns the translated summary
 */
function summaryText(elapsed: number, tokens: number, cost: number): string {
  const parts = [
    ...(elapsed > 0 ? [formatDuration(elapsed)] : []),
    l10n.t("{0} tok", formatNumber(tokens)),
    ...(cost > 0 ? [cost < 0.005 ? "<$0.01" : `$${cost.toFixed(2)}`] : []),
  ];

  return l10n.t("{0} this turn", parts.join(" · "));
}
