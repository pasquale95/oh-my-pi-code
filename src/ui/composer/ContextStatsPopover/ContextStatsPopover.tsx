// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";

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
 * Shows what fills the context window above the totals of the conversation on
 * screen. It opens above the composer. The dock keeps only one of its popovers
 * open and dismisses this one when a pointer lands outside its controls; the
 * owning control supplies both sections: the session's or the subagent's.
 * Focus enters the popover on open, and Escape closes it.
 *
 * @param props the popover inputs
 * @param props.onClose called on Escape
 * @param props.children the context breakdown and the totals section
 * @returns the stats card
 */
export function ContextStatsPopover({
  onClose,
  children,
}: {
  onClose: () => void;
  children: ReactNode;
}): ReactNode {
  const { ref } = usePopover<HTMLDivElement>(onClose);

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
      </div>
      {children}
    </div>
  );
}
