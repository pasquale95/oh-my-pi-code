// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { RpcSessionState } from "../../../protocol/omp";
import { asThinkingLevelSetting, type ThinkingLevelSetting } from "../../../protocol/thinking";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import type { HostStore } from "../../state/store";

/**
 * One selectable thinking level on the slider's scale, ordered least →
 * most intensive with `off` leading. `auto` is not a step here — it is
 * a separate toggle outside the intensity scale entirely.
 */
interface LevelRow {
  // The level the step sets when picked.
  readonly value: ThinkingLevelSetting;
  // The label shown on the step.
  readonly label: string;
}

/**
 * Names a thinking level, in the display language. A level omp adds before this
 * extension knows it shows its raw wire value, never another level's label.
 *
 * @param level the level omp reported or the slider sets
 * @returns the label shown for the level
 */
export function levelLabel(level: string): string {
  switch (level) {
    case "inherit":
      return l10n.t("Inherit");
    case "off":
      return l10n.t("Off");
    case "minimal":
      return l10n.t("Minimal");
    case "low":
      return l10n.t("Low");
    case "medium":
      return l10n.t("Medium");
    case "high":
      return l10n.t("High");
    case "xhigh":
      return l10n.t("Extra High");
    case "max":
      return l10n.t("Max");
    case "auto":
      return l10n.t("Auto");
    default:
      return level;
  }
}

/**
 * Builds the stepped scale: `off`, then the model's supported efforts.
 *
 * @param efforts the model's efforts, ordered least → most intensive
 * @returns the levels in slider order
 */
export function thinkingLevels(efforts: readonly (string | undefined)[]): readonly LevelRow[] {
  // Drop efforts the extension cannot name, so every step sets a real level.
  const valid = efforts
    .map((effort) => asThinkingLevelSetting(effort ?? ""))
    .filter((value): value is ThinkingLevelSetting => Boolean(value));

  return [
    { value: "off", label: levelLabel("off") },
    ...valid.map((value) => ({ value, label: levelLabel(value) })),
  ];
}

/**
 * The thinking-level control: a volume-slider-style drag bar, spanning
 * the dock's full width, that opens above the whole composer box.
 *
 * Steps come from the active model's own `thinking.efforts` (already
 * ordered least → most intensive — see ModelSummary's own doc comment),
 * with `off` prepended at the low end — NOT from a fixed list:
 * session-controller's set_thinking_level path performs zero
 * validation, so offering a level the model doesn't support would
 * return success:true and silently leave `thinkingLevel` undefined. A
 * model with `thinking: undefined` has no controllable effort surface at
 * all; the dock pill renders disabled instead of opening this popover.
 *
 * `auto` sits outside the intensity scale entirely — dragging a slider
 * to a discrete step and having it land on "auto" reads as an odd extra
 * stop, so it is a separate checkbox next to the header instead.
 * `isAuto`/`onAutoChange` are owned by ThinkingControl, not local state here:
 * setThinkingLevel("auto") resolves server-side to a concrete
 * provisional effort immediately, and every subsequent sessionState push
 * echoes that resolved effort back as `thinkingLevel` — never the literal
 * "auto" string. This popover unmounts on close, so its persistent control
 * retains the flag across visits.
 * Turning it on sends `setThinkingLevel("auto")` and disables the
 * slider; turning it off re-sends whatever level the slider is still
 * parked on.
 *
 * A native `<input type="range">`, stretched invisibly over the whole
 * lane, drives the drag: browser-native dragging, click-to-jump, and
 * arrow-key stepping for free, snapped to one step per level. Every
 * value change sends `setThinkingLevel` immediately (`onChange` fires
 * per step while dragging, matching a real volume slider) rather than
 * requiring a separate confirm step. A pill-shaped lane, a gradient fill up
 * to the thumb, discrete dots, and a ringed thumb share the same inset so the
 * selected effort stays aligned.
 * Escape and an outside click (DockBar's pointerdown listener) close it.
 * Opened by the step shortcut, it leaves focus in the composer, and typing
 * there closes it too.
 *
 * @param sessionState omp's own session state, when a session exists
 * @param store used to send the setThinkingLevel intent
 * @param onClose called after dismissal
 * @param isAuto whether auto-thinking is on, owned by ThinkingControl
 * @param onAutoChange called when the user toggles the auto checkbox
 * @param takeFocus whether opening moves focus into the slider
 * @returns the popover, or null when the model has no effort surface
 */
export function ThinkingPopover({
  sessionState,
  store,
  onClose,
  isAuto,
  onAutoChange,
  takeFocus = true,
}: {
  sessionState: RpcSessionState | undefined;
  store: HostStore;
  onClose: () => void;
  isAuto: boolean;
  onAutoChange: (isAuto: boolean) => void;
  takeFocus?: boolean;
}): ReactNode {
  // Build the slider scale from the active model's supported efforts.
  const efforts = sessionState?.model?.thinking?.efforts ?? [];
  const levels = useMemo(() => thinkingLevels(efforts), [efforts]);

  // Seeded from the level active when the popover opened.
  const activeLevel = sessionState?.thinkingLevel as string | undefined;
  const [index, setIndex] = useState(() => {
    const found = levels.findIndex((level) => level.value === activeLevel);

    return found >= 0 ? found : 0;
  });

  // Follow levels set outside the slider, such as the step shortcut. While
  // Auto is on, the echoed level is the judge's choice, so the slider stays parked.
  const [seenLevel, setSeenLevel] = useState(activeLevel);
  if (activeLevel !== seenLevel) {
    setSeenLevel(activeLevel);
    const found = levels.findIndex((level) => level.value === activeLevel);
    if (!isAuto && found >= 0) {
      setIndex(found);
    }
  }
  const { ref } = usePopover<HTMLDivElement>(onClose, takeFocus);

  // Read the selected effort, the upper bound, and how far along the scale it sits.
  const current = levels[index];
  const maxIndex = Math.max(levels.length - 1, 0);
  const progress = maxIndex > 0 ? index / maxIndex : 0;
  const rest = 1 - progress;

  /**
   * Toggles Auto while preserving the slider's parked manual effort.
   */
  const toggleAuto = () => {
    // Forward the chosen mode and restore manual effort when Auto is disabled.
    if (isAuto) {
      onAutoChange(false);
      if (current) {
        store.sendIntent({ kind: "setThinkingLevel", level: current.value });
      }
    } else {
      onAutoChange(true);
      store.sendIntent({ kind: "setThinkingLevel", level: "auto" });
    }
  };

  // While open, the Auto shortcut acts like the switch, keeping the parked level.
  useEffect(
    () =>
      store.onThinkingShortcut((action) => {
        if (action === "toggleAuto") {
          toggleAuto();
        }
      }),
    [store, toggleAuto],
  );

  // Render the Auto switch and native effort slider.
  return (
    <div
      ref={ref}
      className="omp-popover omp-thinking-popover"
      role="dialog"
      aria-label={l10n.t("Thinking level")}
      tabIndex={-1}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name="lightbulb" />
          {l10n.t("Thinking effort")}
        </h2>
        <label className="omp-thinking-auto-toggle">
          {l10n.t("Auto")}
          <button
            type="button"
            role="switch"
            aria-checked={isAuto}
            aria-label={l10n.t("Auto")}
            className="omp-ios-switch"
            data-on={isAuto || undefined}
            onClick={toggleAuto}
          >
            <span className="omp-ios-switch-thumb" />
          </button>
        </label>
      </div>
      <div className="omp-thinking-slider" data-disabled={isAuto}>
        <div
          className="omp-thinking-slider-fill"
          aria-hidden
          style={{ clipPath: `inset(0 calc(${rest * 100}% - ${rest * 22}px) 0 0 round 999px)` }}
        />
        <div className="omp-thinking-slider-dots" aria-hidden>
          {levels.map((level, i) => (
            <span
              key={level.value}
              className="omp-thinking-slider-dot"
              data-current={i === index}
            />
          ))}
        </div>
        <div className="omp-thinking-slider-thumb-lane" aria-hidden>
          <span
            className="omp-thinking-slider-thumb"
            data-off={current?.value === "off" || undefined}
            style={{ left: `${progress * 100}%` }}
          />
        </div>
        <input
          autoFocus={takeFocus && !isAuto}
          type="range"
          className="omp-thinking-slider-input"
          aria-label={l10n.t("Thinking level")}
          aria-valuetext={current?.label}
          disabled={isAuto}
          min={0}
          max={maxIndex}
          step={1}
          value={index}
          onChange={(e) => {
            const i = Number(e.target.value);
            setIndex(i);
            const level = levels[i];
            if (level) {
              store.sendIntent({ kind: "setThinkingLevel", level: level.value });
            }
          }}
        />
      </div>
      <div className="omp-thinking-scale" aria-hidden>
        {levels.map((level, i) => (
          <span
            key={level.value}
            data-current={(!isAuto && i === index) || undefined}
            style={{ left: `${maxIndex > 0 ? (i / maxIndex) * 100 : 0}%` }}
          >
            {level.label}
          </span>
        ))}
      </div>
    </div>
  );
}
