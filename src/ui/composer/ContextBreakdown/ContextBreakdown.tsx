// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useState, type ReactNode } from "react";
import type {
  CompactionBoundaries,
  ContextCategoryBreakdown,
  ContextCategoryUsage,
} from "../../../protocol/omp";
import { formatTokens } from "../../helpers/format";
import type { HostStore } from "../../state/store";
import type { ContextUsage } from "../ContextMeter/ContextMeter";
import { isContextHot } from "../helpers/compaction-marks";

/**
 * What loading the breakdown has led to so far; empty until the first reply.
 */
interface BreakdownResult {
  // The window, its used tokens and every category, as omp reported them together.
  readonly breakdown?: ContextCategoryBreakdown;
  // Whether omp could not supply it.
  readonly hasFailed?: boolean;
}

// Ids of the two parts of the window that hold no tokens; omp's categories bring their own.
const BUFFER = "buffer";
const FREE = "free";

/**
 * Names a category in the user's language.
 *
 * @param category the category as omp reports it
 * @returns the translated name, or omp's own label for a category the extension does not know
 */
function categoryLabel(category: ContextCategoryUsage): string {
  switch (category.id) {
    case "system-prompt":
      return l10n.t("System prompt");
    case "instruction-files":
      return l10n.t("Instruction files");
    case "skills":
      return l10n.t("Skills");
    case "built-in-tools":
      return l10n.t("Built-in tools");
    case "custom-tools":
      return l10n.t("Custom tools");
    case "user-messages":
      return l10n.t("User / developer messages");
    case "assistant-messages":
      return l10n.t("Assistant messages");
    case "assistant-thinking":
      return l10n.t("Assistant thinking");
    case "tool-calls":
      return l10n.t("Tool calls");
    case "tool-output":
      return l10n.t("Tool output");
    default:
      return (category as ContextCategoryUsage).label;
  }
}

/**
 * Formats a share of the context window with one decimal.
 *
 * @param tokens the tokens of one part
 * @param contextWindow the size of the window in tokens
 * @returns the share, such as `6.4%`, or `<0.1%` for a part too small to round
 */
function formatShare(tokens: number, contextWindow: number): string {
  const percent = (tokens / contextWindow) * 100;

  return percent > 0 && percent < 0.1 ? "<0.1%" : `${percent.toFixed(1)}%`;
}

/**
 * Loads what fills the main session's context window, and loads it again each
 * time omp reports the session's usage while it is on screen. A model switch is
 * such a report too, also when the token count stays the same.
 *
 * @param store used to ask the host; absent for a subagent, which omp has no breakdown for
 * @param usage the reported usage, a new object with each report
 * @returns the breakdown once loaded, and whether loading it failed
 */
function useBreakdown(store: HostStore | undefined, usage: ContextUsage): BreakdownResult {
  const [result, setResult] = useState<BreakdownResult>({});

  // The last breakdown stays until the new one arrives; a reply to an older request is dropped.
  useEffect(() => {
    let active = true;
    store
      ?.requestContextBreakdown()
      .then((breakdown) => {
        if (active) {
          setResult({ breakdown });
        }
      })
      .catch(() => {
        if (active) {
          setResult({ hasFailed: true });
        }
      });

    return () => {
      active = false;
    };
  }, [store, usage]);

  return result;
}

/**
 * Shows where the context window goes: the tokens in use, the room left before
 * omp compacts, one bar for the whole window and a list that names its parts.
 * Pointing at a part, in the bar or in the list, picks it out in both.
 *
 * @param props the breakdown inputs
 * @param props.usage the live context usage
 * @param props.marks where omp compacts, when it does so on its own
 * @param props.store loads the breakdown; absent for a subagent, whose bar has one color
 * @returns the figures, the bar and its list
 */
export function ContextBreakdown({
  usage,
  marks,
  store,
}: {
  usage: ContextUsage;
  marks: CompactionBoundaries | undefined;
  store: HostStore | undefined;
}): ReactNode {
  const { breakdown, hasFailed } = useBreakdown(store, usage);
  const [pointed, setPointed] = useState<string>();

  // A breakdown brings its own token count, which is newer than the reported one during a turn, so
  // the figures and the rows always add up. One for another window belongs to the previous model.
  const { contextWindow } = usage;
  const loaded = breakdown?.contextWindow === contextWindow ? breakdown : undefined;
  const tokens = loaded?.usedTokens ?? usage.tokens;

  // Without a window there is nothing to take a share of.
  if (!contextWindow) {
    return (
      <div className="omp-context-breakdown">
        <p className="omp-context-headline">
          <strong>{formatTokens(tokens)}</strong>
        </p>
      </div>
    );
  }

  // The parts are whole tokens that add up to the window: past the threshold, the used tokens eat
  // into the buffer.
  const threshold = marks
    ? Math.round((contextWindow * marks.thresholdPercent) / 100)
    : contextWindow;
  const buffer = Math.max(0, contextWindow - Math.max(threshold, tokens));
  const free = Math.max(0, contextWindow - tokens - buffer);

  // Say how much room is left before omp steps in, or in the window when it never does.
  const percent = Math.max(0, Math.min(100, (tokens / contextWindow) * 100));
  const compactsAt = Math.round(marks?.thresholdPercent ?? 100);
  const room = !marks
    ? l10n.t("{0} free", formatTokens(free))
    : free > 0
      ? l10n.t("{0} left before auto-compaction at {1}%", formatTokens(free), compactsAt)
      : l10n.t("Past auto-compaction at {0}%", compactsAt);

  // Empty categories have no part in the bar and no row.
  const used = (loaded?.categories ?? [])
    .filter((category) => category.tokens > 0)
    .map((category) => ({
      id: category.id as string,
      label: categoryLabel(category),
      tokens: category.tokens,
    }));
  const parts = [
    ...used,
    ...(marks ? [{ id: BUFFER, label: l10n.t("Auto-compact buffer"), tokens: buffer }] : []),
    { id: FREE, label: l10n.t("Free space"), tokens: free },
  ];

  return (
    <div
      className="omp-context-breakdown"
      data-hot={isContextHot(percent, marks)}
      data-pointing={pointed !== undefined}
    >
      <div className="omp-context-headline">
        <span>
          <strong>{formatTokens(tokens)}</strong>{" "}
          {l10n.t("of {0} tokens · {1}%", formatTokens(contextWindow), Math.round(percent))}
        </span>
        <span className="omp-context-room">{room}</span>
      </div>

      <div className="omp-context-bar" aria-hidden onPointerLeave={() => setPointed(undefined)}>
        <div className="omp-context-bar-track">
          <span className="omp-context-bar-free" onPointerEnter={() => setPointed(FREE)} />
          {marks ? (
            <span
              className="omp-context-bar-buffer"
              data-pointed={pointed === BUFFER}
              style={{ left: `${Math.max(marks.thresholdPercent, percent)}%` }}
              onPointerEnter={() => setPointed(BUFFER)}
            />
          ) : null}
          <span
            className="omp-context-bar-used"
            style={{ width: `${percent}%` }}
            onPointerEnter={() => setPointed(undefined)}
          >
            {used.map((part) => (
              <span
                key={part.id}
                className="omp-context-bar-part"
                data-part={part.id}
                data-pointed={pointed === part.id}
                style={{ flexGrow: part.tokens }}
                onPointerEnter={() => setPointed(part.id)}
              />
            ))}
          </span>
        </div>
        {marks ? (
          <span
            className="omp-context-bar-threshold"
            style={{ left: `${marks.thresholdPercent}%` }}
          />
        ) : null}
      </div>

      {hasFailed ? (
        <div className="omp-popover-empty">{l10n.t("Couldn’t load the breakdown.")}</div>
      ) : null}
      <ul className="omp-context-legend" onPointerLeave={() => setPointed(undefined)}>
        {parts.map((part) => (
          <li
            key={part.id}
            data-part={part.id}
            data-pointed={pointed === part.id}
            onPointerEnter={() => setPointed(part.id)}
          >
            <span className="omp-context-swatch" />
            <span className="omp-stat-label">{part.label}</span>
            <span className="omp-stat-value">{formatTokens(part.tokens)}</span>
            <span className="omp-context-share">{formatShare(part.tokens, contextWindow)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
