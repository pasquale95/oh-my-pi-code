// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { ModeToggleId } from "../../../protocol/host-state";
import type { RpcSessionState } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";
import { ModeTogglePopover, modeToggleDefs } from "../ModeTogglePopover/ModeTogglePopover";

/**
 * Renders the active mode summary and its toggle popover.
 *
 * @param activeModeToggles enabled mode toggles
 * @param unavailableModeToggles toggles unavailable for the current model
 * @param advisors the advisors omp runs while its advisor setting is on
 * @param store forwards mode selections
 * @param disabled whether the mode popover cannot be opened
 * @param isOpen whether the mode popover is open
 * @param onToggle toggles the shared dock popover selection
 * @param onClose closes the mode popover
 * @returns the mode control and its open popover
 */
export function ModesControl({
  activeModeToggles,
  unavailableModeToggles,
  advisors,
  store,
  disabled = false,
  isOpen,
  onToggle,
  onClose,
}: {
  activeModeToggles: readonly ModeToggleId[];
  unavailableModeToggles: readonly ModeToggleId[];
  advisors?: RpcSessionState["advisors"];
  store: HostStore;
  disabled?: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}): ReactNode {
  // The toggle names come from the catalog, translated when the dock renders.
  const defs = modeToggleDefs();
  const loneToggle = activeModeToggles.length === 1 ? activeModeToggles[0] : undefined;

  // Keep the summary and switches bound to the same host-reported mode state.
  return (
    <>
      <button
        type="button"
        className="omp-dock-chip omp-mode-chip"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        title={
          activeModeToggles.length === 0
            ? l10n.t("Modes — click to enable")
            : activeModeToggles.length === 1
              ? l10n.t("{0} — click to change", defs.find((d) => d.id === loneToggle)?.label ?? "")
              : l10n.t("{0} modes active — click to change", activeModeToggles.length)
        }
        disabled={disabled}
        onClick={onToggle}
      >
        {activeModeToggles.length === 0 ? (
          <span className="omp-mode-chip-label">{l10n.t("Modes")}</span>
        ) : activeModeToggles.length === 1 ? (
          <>
            <Icon name={defs.find((d) => d.id === loneToggle)?.icon ?? "zap"} />
            <span className="omp-mode-chip-label">
              {defs.find((d) => d.id === loneToggle)?.label}
            </span>
          </>
        ) : (
          activeModeToggles.map((id) => (
            <Icon key={id} name={defs.find((d) => d.id === id)?.icon ?? "zap"} />
          ))
        )}
      </button>
      {isOpen ? (
        <ModeTogglePopover
          activeModeToggles={activeModeToggles}
          unavailableModeToggles={unavailableModeToggles}
          advisors={advisors}
          store={store}
          onClose={onClose}
        />
      ) : null}
    </>
  );
}
