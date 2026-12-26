// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { SubagentSnapshot } from "../../../protocol/host-state";
import { formatTokens } from "../ContextMeter/ContextMeter";
import { StatRow } from "../ContextStatsPopover/ContextStatsPopover";

/**
 * Lists the run figures the CLI reported for one subagent. A figure the CLI
 * did not report has no row.
 *
 * @param subagent the subagent's reported figures
 * @returns the totals section, or a note when the CLI reported none
 */
export function SubagentTotals({
  subagent,
}: {
  subagent: Pick<SubagentSnapshot, "tokens" | "requests" | "cost" | "durationMs">;
}): ReactNode {
  const { tokens, requests, cost, durationMs } = subagent;
  if (
    tokens === undefined &&
    requests === undefined &&
    cost === undefined &&
    durationMs === undefined
  ) {
    return <div className="omp-popover-empty">{l10n.t("No run totals reported.")}</div>;
  }

  return (
    <div className="omp-stat-section">
      <h3 className="omp-stat-heading">{l10n.t("Agent totals")}</h3>
      {tokens !== undefined ? (
        <StatRow icon="symbol-numeric" label={l10n.t("Tokens")} value={formatTokens(tokens)} />
      ) : null}
      {requests !== undefined ? (
        <StatRow icon="comment-discussion" label={l10n.t("Requests")} value={requests} />
      ) : null}
      {cost !== undefined ? (
        <StatRow
          icon="credit-card"
          label={l10n.t("Cost")}
          value={cost > 0 ? `$${cost.toFixed(4)}` : "—"}
        />
      ) : null}
      {durationMs !== undefined ? (
        <StatRow
          icon="clock"
          label={l10n.t("Duration")}
          value={`${Math.round(durationMs / 1000)}s`}
        />
      ) : null}
    </div>
  );
}
