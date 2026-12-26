// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { CSSProperties, ReactNode } from "react";
import type { RpcSessionState } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import { isContextHot, type CompactionMarks } from "../helpers/compaction-marks";

/**
 * How full a context window is, as the CLI reports it.
 */
export type ContextUsage = NonNullable<RpcSessionState["contextUsage"]>;

/**
 * Shows how full the context window is: a bar in the straight part of the
 * composer's top edge, with the figure above its right end. Both are one
 * button, which opens the context statistics.
 *
 * Two marks on the bar show where omp may prepare and runs auto-compaction, and
 * the bar and its figure turn to the theme's warning color from the first one.
 * It is a readout, not a compaction control: compaction belongs to the CLI or
 * an explicit user command.
 *
 * @param usage the context usage of the session or subagent on screen, when known
 * @param marks where omp is expected to compact, when it does so on its own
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
  marks?: CompactionMarks;
  isOpen?: boolean;
  onToggle?: () => void;
}): ReactNode {
  if (!usage) {
    return null;
  }

  // Each mark explains itself on hover, and the tooltip of the whole meter repeats both.
  const prepares = marks
    ? l10n.t("omp may prepare the compaction summary from about {0}%", Math.round(marks.prepare))
    : undefined;
  const compacts = marks
    ? l10n.t("omp compacts the context at about {0}%", Math.round(marks.compact))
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
  const detail = marks ? `${used}\n${prepares}\n${compacts}` : used;

  // The spoken name starts with the visible figure, so it can be heard and said.
  const name = usage.contextWindow
    ? `${percent}% / ${formatTokens(usage.contextWindow)}, ${detail}`
    : detail;

  return (
    <button
      type="button"
      className="omp-context-meter"
      data-hot={isContextHot(clamped, marks)}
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
      {marks ? (
        <>
          <span
            className="omp-context-mark"
            data-kind="prepare"
            title={prepares}
            style={{ left: `${marks.prepare}%` }}
          >
            <Icon name="sparkle" />
          </span>
          <span
            className="omp-context-mark"
            data-kind="compact"
            title={compacts}
            style={{ left: `${marks.compact}%` }}
          >
            <Icon name="fold" />
          </span>
        </>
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

/**
 * Formats a token count compactly (1.0M / 128K / 940).
 *
 * @param tokens the raw token count
 * @returns the short label
 */
export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`;
  }

  return String(tokens);
}
