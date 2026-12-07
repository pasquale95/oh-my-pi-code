// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";
import { SessionPopover } from "../SessionPopover/SessionPopover";

/**
 * Keeps the session-picker trigger and its request-driven popover together.
 *
 * @param store the store used by the picker to load and switch saved sessions
 * @param currentSessionFile the active saved session, marked current rather than switched again
 * @param isOpen whether the header's shared popover state selects this control
 * @param onToggle toggles the picker while closing any other header popover
 * @param onClose dismisses the picker after selection or Escape
 * @returns the session button and, while open, its session picker without a layout wrapper
 */
export function SessionControl({
  store,
  currentSessionFile,
  isOpen,
  onToggle,
  onClose,
}: {
  store: HostStore;
  currentSessionFile?: string;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}): ReactNode {
  // Let the header coordinate visibility while the picker owns loading and selection.
  return (
    <>
      <button
        type="button"
        className="omp-icon-button"
        aria-label={l10n.t("Switch session")}
        title={l10n.t("Switch session")}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={onToggle}
      >
        <Icon name="history" />
      </button>
      {isOpen ? (
        <SessionPopover store={store} currentSessionFile={currentSessionFile} onClose={onClose} />
      ) : null}
    </>
  );
}
