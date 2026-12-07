// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { RpcSessionState } from "../../../protocol/omp";
import { ContextRingGlyph } from "../../components/ContextRingGlyph/ContextRingGlyph";

/**
 * How full a context window is, as the CLI reports it.
 */
export type ContextUsage = NonNullable<RpcSessionState["contextUsage"]>;

/**
 * Context-window usage as a ring gauge rather than a percentage string —
 * the number matters less than the answer to "how much room is left before
 * compaction". Draws as an SVG arc so it reads at 14px in a dock row.
 *
 * The stroke switches to the theme's warning colour past 80%, which is
 * where omp's own auto-compaction starts mattering to the user. A title
 * attribute explains the numbers on hover; the owning header control
 * opens context statistics on click. It is a readout, not a compaction
 * control: compaction belongs to the CLI or an explicit user command.
 *
 * @param usage the context usage of the session or subagent on screen, when known
 * @param isOpen whether the statistics popover is open
 * @param onToggle opens or closes the owning control's context statistics popover
 * @returns the ring, or null when usage is unknown
 */
export function ContextRing({
  usage,
  isOpen,
  onToggle,
}: {
  usage?: ContextUsage;
  isOpen?: boolean;
  onToggle?: () => void;
}): ReactNode {
  if (!usage) {
    return null;
  }
  const clamped = Math.max(0, Math.min(100, usage.percent));
  const detail = usage.contextWindow
    ? l10n.t(
        "{0} of {1} tokens used",
        formatTokens(usage.tokens),
        formatTokens(usage.contextWindow),
      )
    : l10n.t("{0}% of the context window used", Math.round(clamped));

  return (
    <button
      type="button"
      className="omp-context-ring"
      title={detail}
      aria-label={detail}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
      onClick={onToggle}
    >
      <ContextRingGlyph percent={clamped} />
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
