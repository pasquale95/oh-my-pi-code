// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { CSSProperties, ReactNode } from "react";
import type { CompactionBoundaries, RpcSessionState } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import { formatTokens } from "../../helpers/format";
import { isContextHot } from "../helpers/compaction-marks";

/**
 * How full a context window is, as the CLI reports it.
 */
export type ContextUsage = NonNullable<RpcSessionState["contextUsage"]>;

/**
 * Shows how full the context window is: a bar in the straight part of the
 * composer's top edge, with the figure above its right end. Both are one
 * button, which opens the context statistics.
 *
 * Two marks on the bar show where omp prepares and runs auto-compaction, and
 * the bar and its figure turn to the theme's warning color from the first one.
 * It is a readout, not a compaction control: compaction belongs to the CLI or
 * an explicit user command.
 *
 * @param usage the context usage of the session or subagent on screen, when known
 * @param marks where omp compacts, when it does so on its own
 * @param isOpen whether the statistics popover is open
 * @param onToggle opens or closes the owning control's context statistics popover
 * @returns the bar and its figure, or null when usage is unknown
 */
export function ContextMeter({
  usage,
  marks,
  isOpen,
  onToggle,
}: {
  usage?: ContextUsage;
  marks?: CompactionBoundaries;
  isOpen?: boolean;
  onToggle?: () => void;
}): ReactNode {
  if (!usage) {
    return null;
  }

  // Each mark says on hover what omp does there; the tooltip of the whole meter only says where.
  const prepare = marks?.speculationPercent ?? undefined;
  const prepares =
    prepare === undefined
      ? undefined
      : l10n.t("Compaction summary starts at {0}%", Math.round(prepare));
  const compacts = marks
    ? l10n.t("Auto-compaction at {0}%", Math.round(marks.thresholdPercent))
    : undefined;

  // The tooltip gives the exact tokens, the visible figure only the share of the window.
  const clamped = Math.max(0, Math.min(100, usage.percent));
  const percent = Math.round(clamped);
  const used = usage.contextWindow
    ? l10n.t(
        "{0} of {1} tokens used",
        formatTokens(usage.tokens),
        formatTokens(usage.contextWindow),
      )
    : l10n.t("{0}% of the context window used", percent);
  const detail = [used, prepares, compacts].filter((line) => line !== undefined).join("\n");

  // The spoken name starts with the visible figure, so it can be heard and said.
  const name = usage.contextWindow
    ? `${percent}% / ${formatTokens(usage.contextWindow)}, ${detail}`
    : detail;

  return (
    <button
      type="button"
      className="omp-context-meter"
      data-hot={isContextHot(clamped, marks)}
      data-empty={clamped === 0}
      title={detail}
      aria-label={name}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
      onClick={onToggle}
      style={{ "--omp-context-used": `${clamped}%` } as CSSProperties}
    >
      <span className="omp-context-track">
        <span className="omp-context-fill" />
      </span>
      {prepare !== undefined ? (
        <span
          className="omp-context-mark"
          data-kind="prepare"
          title={`${prepares}\n${l10n.t("Prepared in the background to save time later.")}`}
          style={{ left: `${prepare}%` }}
        >
          <Icon name="sparkle" />
        </span>
      ) : null}
      {marks ? (
        <span
          className="omp-context-mark"
          data-kind="compact"
          title={`${compacts}\n${l10n.t("The conversation is condensed to free up space.")}`}
          style={{ left: `${marks.thresholdPercent}%` }}
        >
          <Icon name="fold" />
        </span>
      ) : null}
      <span className="omp-context-figure">
        {`${percent}%`}
        {usage.contextWindow ? (
          <span className="omp-context-window"> / {formatTokens(usage.contextWindow)}</span>
        ) : null}
      </span>
    </button>
  );
}
