// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import { formatTokens, type ContextUsage } from "../ContextMeter/ContextMeter";
import { isContextHot, type CompactionMarks } from "../helpers/compaction-marks";

/**
 * One decorated stat row: an icon, a label, and a right-aligned value.
 *
 * @param props the icon, label, and value to display
 * @returns the rendered stat row
 */
export function StatRow({
  icon,
  label,
  value,
}: {
  icon: string;
  label: string;
  value: ReactNode;
}): ReactNode {
  return (
    <div className="omp-stat-row">
      <Icon name={icon} />
      <span className="omp-stat-label">{label}</span>
      <span className="omp-stat-value">{value}</span>
    </div>
  );
}

/**
 * Shows live context-window usage above the totals of the conversation on
 * screen. The owning header control positions this popover below the header,
 * coordinates it with the session picker so only one is open, and supplies the
 * totals section: the session's or the subagent's. Focus enters the popover on
 * open, Escape closes it, and the header dismisses it when a pointer lands
 * outside its controls.
 *
 * @param props the popover inputs
 * @param props.usage the live context usage, when known
 * @param props.marks where omp is expected to compact, when it does so on its own
 * @param props.onClose called on Escape
 * @param props.children the totals section shown below the usage
 * @returns the stats card
 */
export function ContextStatsPopover({
  usage,
  marks,
  onClose,
  children,
}: {
  usage: ContextUsage | undefined;
  marks: CompactionMarks | undefined;
  onClose: () => void;
  children: ReactNode;
}): ReactNode {
  const { ref } = usePopover<HTMLDivElement>(onClose);
  const free = usage?.contextWindow ? usage.contextWindow - usage.tokens : undefined;
  const clamped = usage ? Math.max(0, Math.min(100, usage.percent)) : 0;

  return (
    <div
      ref={ref}
      className="omp-popover omp-popover-body omp-context-popover"
      role="dialog"
      aria-label={l10n.t("Context usage")}
      tabIndex={-1}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name="pie-chart" />
          {l10n.t("Context usage")}
        </h2>
        {usage ? <span className="omp-control-value">{Math.round(clamped)}%</span> : null}
      </div>
      {usage ? (
        <>
          <div className="omp-context-bar" data-hot={isContextHot(clamped, marks)} aria-hidden>
            <div className="omp-context-bar-fill" style={{ width: `${clamped}%` }} />
          </div>
          <div className="omp-stat-section">
            <StatRow
              icon="symbol-numeric"
              label={l10n.t("Tokens")}
              value={
                usage.contextWindow
                  ? `${formatTokens(usage.tokens)} / ${formatTokens(usage.contextWindow)}`
                  : formatTokens(usage.tokens)
              }
            />
            {free !== undefined ? (
              <StatRow icon="database" label={l10n.t("Free space")} value={formatTokens(free)} />
            ) : null}
          </div>
        </>
      ) : null}
      {children}
    </div>
  );
}
