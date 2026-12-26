// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useState, type ReactNode } from "react";
import type { SessionStatsSummary } from "../../../protocol/webview-messages";
import type { HostStore } from "../../state/store";
import { formatTokens } from "../ContextMeter/ContextMeter";
import { StatRow } from "../ContextStatsPopover/ContextStatsPopover";

/**
 * Lists the main session's totals. They are not part of the snapshot, so they
 * are fetched each time the section mounts.
 *
 * @param store used to fetch the session stats
 * @returns the totals section, or a loading or failure note
 */
export function SessionTotals({ store }: { store: HostStore }): ReactNode {
  const [stats, setStats] = useState<SessionStatsSummary>();
  const [error, setError] = useState(false);

  // Ask for fresh totals; a late reply after unmount is dropped.
  useEffect(() => {
    let active = true;
    store
      .requestSessionStats()
      .then((result) => {
        if (active) {
          setStats(result);
        }
      })
      .catch(() => {
        if (active) {
          setError(true);
        }
      });

    return () => {
      active = false;
    };
  }, [store]);

  if (error) {
    return <div className="omp-popover-empty">{l10n.t("Couldn’t load stats.")}</div>;
  }
  if (!stats) {
    return <div className="omp-popover-empty">{l10n.t("Loading stats…")}</div>;
  }

  // Some provider calls reported no token counts, so the token and cost totals are only a minimum.
  const plus = stats.tokensMissingCalls ? "+" : "";

  return (
    <div className="omp-stat-section">
      <h3 className="omp-stat-heading">{l10n.t("Session totals")}</h3>
      <StatRow icon="comment-discussion" label={l10n.t("Messages")} value={stats.totalMessages} />
      <StatRow icon="tools" label={l10n.t("Tool calls")} value={stats.toolCalls} />
      <StatRow
        icon="arrow-swap"
        label={l10n.t("Input / Output")}
        value={`${formatTokens(stats.tokens.input)}${plus} / ${formatTokens(stats.tokens.output)}${plus}`}
      />
      <StatRow
        icon="save"
        label={l10n.t("Cache read / write")}
        value={`${formatTokens(stats.tokens.cacheRead)}${plus} / ${formatTokens(stats.tokens.cacheWrite)}${plus}`}
      />
      <StatRow
        icon="credit-card"
        label={l10n.t("Cost")}
        value={stats.cost > 0 || plus ? `$${stats.cost.toFixed(4)}${plus}` : "—"}
      />
      {stats.aiu && (
        <StatRow icon="sparkle" label={l10n.t("AI credits")} value={formatAiCredits(stats.aiu)} />
      )}
    </div>
  );
}

/**
 * Formats reported AI credits the way omp does: four decimals, with a trailing
 * `+` when some calls never reported their charge, so the total is a minimum.
 *
 * @param aiu the reported charge in billionths of a credit and the unreported call count
 * @returns the credits text, e.g. `1.2500` or `1.2500+`
 */
function formatAiCredits(aiu: NonNullable<SessionStatsSummary["aiu"]>): string {
  return `${(aiu.nano / 1e9).toFixed(4)}${aiu.unknownCalls > 0 ? "+" : ""}`;
}
