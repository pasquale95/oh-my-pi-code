// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { asThinkingLevelSetting, type ThinkingLevelSetting } from "../../../protocol/thinking";
import { Icon } from "../../components/Icon/Icon";
import { levelLabel } from "../helpers/thinking-level";

// The hottest look of the bar; the lowest step has heat 0 and stays gray.
const MAX_HEAT = 5;

/**
 * The thinking slider of one model, at the foot of the model lists. Its fill runs to the
 * level and gets hotter the higher the level is; the level and the model it belongs to are
 * named in the middle.
 *
 * Auto is a switch next to the slider, not a step of it. While Auto is on, the level the
 * CLI reports is its own choice for the message, so the slider stays parked on the last
 * manual level, and turning Auto off selects that level again.
 *
 * A native range input lies invisibly over the track, which gives dragging, clicking and
 * arrow keys. Give the bar the model as its `key`, so another model starts from its own level.
 *
 * @param levels the levels the model can select, Auto included; empty when it has none
 * @param level the manual level in use
 * @param isAuto whether Auto is on
 * @param model the model the slider belongs to, as `provider/id`
 * @param onSelect called with the chosen level or `"auto"`
 * @param onAccept called when the user presses Enter on the slider
 * @param stepRef receives a function that moves the slider by a number of steps
 * @returns the bar
 */
export function ThinkingBar({
  levels,
  level,
  isAuto,
  model,
  onSelect,
  onAccept,
  stepRef,
}: {
  levels: readonly string[];
  level: string | undefined;
  isAuto: boolean;
  model: string;
  onSelect: (level: ThinkingLevelSetting) => void;
  onAccept: () => void;
  stepRef: RefObject<((delta: number) => void) | null>;
}): ReactNode {
  // Auto has its own switch, and a level the extension cannot name cannot be set.
  const steps = levels
    .map(asThinkingLevelSetting)
    .filter((step): step is ThinkingLevelSetting => step !== undefined && step !== "auto");
  const [index, setIndex] = useState(() => Math.max(0, steps.indexOf(level as never)));

  // Follow a level set elsewhere, such as with the cycle shortcut, but not the one Auto picks.
  const [seen, setSeen] = useState({ level, isAuto });
  if (level !== seen.level || isAuto !== seen.isAuto) {
    setSeen({ level, isAuto });
    const found = steps.indexOf(level as never);
    if (!isAuto && found >= 0) {
      setIndex(found);
    }
  }

  // Work out how far along the track the level sits, and how hot it looks there.
  const last = Math.max(steps.length - 1, 0);
  const current = steps[Math.min(index, last)];
  const progress = last > 0 ? Math.min(index, last) / last : 0;
  const isUnsupported = levels.length === 0;
  const isLocked = isAuto || isUnsupported;
  const label = isAuto ? l10n.t("Auto") : levelLabel(current ?? "off");

  /**
   * Moves the slider to a step and selects its level.
   *
   * @param next the step to move to
   */
  const moveTo = (next: number) => {
    const chosen = steps[next];
    if (chosen) {
      setIndex(next);
      onSelect(chosen);
    }
  };

  // Let the box the user searches in move the slider with its own arrow keys.
  useEffect(() => {
    stepRef.current = (delta) => {
      if (!isLocked) {
        moveTo(index + delta);
      }
    };

    return () => {
      stepRef.current = null;
    };
  });

  return (
    <div className="omp-thinking-bar" data-unsupported={isUnsupported || undefined}>
      <Icon name="thinking" />
      <div
        className="omp-thinking-track"
        data-heat={isLocked ? 0 : Math.round(progress * MAX_HEAT)}
        title={isUnsupported ? l10n.t("This model has no thinking control") : undefined}
        style={{ "--omp-thinking-progress": progress } as CSSProperties}
      >
        <span className="omp-thinking-fill" aria-hidden />
        {steps.map((step, i) => (
          <span
            key={step}
            className="omp-thinking-dot"
            data-current={i === index}
            aria-hidden
            style={{ "--omp-thinking-step": last > 0 ? i / last : 0 } as CSSProperties}
          />
        ))}
        <span className="omp-thinking-value" aria-hidden>
          <span className="omp-thinking-name">{label}</span>
          <span className="omp-thinking-model">· {model}</span>
        </span>
        <input
          type="range"
          className="omp-thinking-input"
          aria-label={l10n.t("Thinking level")}
          aria-valuetext={label}
          disabled={isLocked}
          min={0}
          max={last}
          step={1}
          value={Math.min(index, last)}
          onChange={(e) => moveTo(Number(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onAccept();
            }
          }}
        />
      </div>
      <label className="omp-thinking-auto">
        {l10n.t("Auto")}
        <button
          type="button"
          role="switch"
          aria-checked={isAuto}
          aria-label={l10n.t("Auto")}
          className="omp-ios-switch"
          data-on={isAuto || undefined}
          disabled={!levels.includes("auto")}
          onClick={() => onSelect(isAuto ? (current ?? "off") : "auto")}
        >
          <span className="omp-ios-switch-thumb" />
        </button>
      </label>
    </div>
  );
}
