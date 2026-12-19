// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { ModeToggleId } from "../../../protocol/host-state";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import type { HostStore } from "../../state/store";

/**
 * Builds the catalog of every tracked toggle, in a fixed display order —
 * independent of which ones happen to be on, so the popover always lists
 * all tracked toggles (unlike the dock chip, which only shows what's active).
 *
 * @returns one entry per tracked toggle, in display order
 */
export function modeToggleDefs(): ReadonlyArray<{
  id: ModeToggleId;
  label: string;
  description: string;
  icon: string;
  command: string;
}> {
  return [
    {
      id: "plan",
      label: l10n.t("Plan"),
      description: l10n.t(
        "The agent explores and writes a plan for your approval before it edits.",
      ),
      icon: "checklist",
      command: "plan",
    },
    {
      id: "advisor",
      label: l10n.t("Advisor"),
      description: l10n.t("A second model reviews each turn and injects notes."),
      icon: "comment-discussion",
      command: "advisor",
    },
    {
      id: "fast",
      label: l10n.t("Fast"),
      description: l10n.t("Requests the provider's priority/speed service tier."),
      icon: "zap",
      command: "fast",
    },
    {
      id: "extendedContext",
      label: l10n.t("Extended context"),
      description: l10n.t("Uses premium long-context windows for this session."),
      icon: "screen-full",
      command: "extended-context",
    },
    {
      id: "computer",
      label: l10n.t("Computer use"),
      description: l10n.t("Exposes the native computer-use tool for this session."),
      icon: "device-desktop",
      command: "computer",
    },
  ];
}

/**
 * Lists every tracked boolean toggle (plan/advisor/fast/extended-context/
 * computer — see ModeToggleId's doc comment) as a titled row with an
 * iOS-style switch, mirroring ModelPopover/ThinkingPopover's
 * spawn-above-the-composer style. Sends the same `/<name> on` /
 * `/<name> off` text a user would type — there is no dedicated RPC
 * command for any of these, so the prompt intent is the only way to
 * drive them. Stays open across flips so more than one can be changed
 * in one visit; only Escape or an outside click (DockBar's own
 * pointerdown listener) closes it.
 *
 * @param activeModeToggles the toggles currently on
 * @param store used to send the on/off prompt
 * @param onClose called on Escape
 * @param unavailableModeToggles toggles the CLI has reported unavailable for the
 *   active model — their switch renders disabled instead of a control that would
 *   silently no-op
 * @returns the popover
 */
export function ModeTogglePopover({
  activeModeToggles,
  unavailableModeToggles,
  store,
  onClose,
}: {
  activeModeToggles: readonly ModeToggleId[];
  unavailableModeToggles: readonly ModeToggleId[];
  store: HostStore;
  onClose: () => void;
}): ReactNode {
  const active = new Set(activeModeToggles);
  const unavailable = new Set(unavailableModeToggles);
  const defs = modeToggleDefs();

  const { ref } = usePopover<HTMLDivElement>(onClose);

  return (
    <div
      ref={ref}
      className="omp-popover omp-mode-toggle-popover"
      role="dialog"
      aria-label={l10n.t("Modes")}
      tabIndex={-1}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name="settings-gear" />
          {l10n.t("Modes")}
        </h2>
        <span className="omp-control-value">
          {active.size === 1 ? l10n.t("1 active") : l10n.t("{0} active", active.size)}
        </span>
      </div>
      {defs.map((def) => {
        const isOn = active.has(def.id);
        const isUnavailable = unavailable.has(def.id);

        return (
          <div
            className="omp-mode-toggle-row"
            data-unavailable={isUnavailable || undefined}
            data-on={isOn || undefined}
            key={def.id}
          >
            <span className="omp-mode-toggle-icon" aria-hidden>
              <Icon name={def.icon} />
            </span>
            <div className="omp-mode-toggle-text">
              <span className="omp-mode-toggle-title">{def.label}</span>
              <span className="omp-mode-toggle-description">
                {isUnavailable ? l10n.t("Unavailable for the current model.") : def.description}
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isOn}
              aria-label={def.label}
              className="omp-ios-switch"
              data-on={isOn || undefined}
              disabled={isUnavailable}
              onClick={() =>
                store.sendIntent(
                  { kind: "prompt", text: `/${def.command} ${isOn ? "off" : "on"}` },
                  { echo: false },
                )
              }
            >
              <span className="omp-ios-switch-thumb" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
