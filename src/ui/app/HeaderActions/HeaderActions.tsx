// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";
import { ContainerToggle } from "../ContainerToggle/ContainerToggle";
import { SessionControl } from "../SessionControl/SessionControl";

/**
 * Arranges the header's tab and conversation creation, the bundled session
 * picker, and the end controls.
 *
 * @param store the destination for host commands and source of saved sessions
 * @param currentSessionFile the active saved session identified inside the picker
 * @param isSessionPickerOpen whether the header's shared state selects the session picker
 * @param onToggleSessionPicker toggles the session picker
 * @param onClose closes the session picker before commands or after its dismissal
 * @param endControls the controls placed after the session picker
 * @returns the header action group, including the session control's optional popover
 */
export function HeaderActions({
  store,
  currentSessionFile,
  isSessionPickerOpen,
  onToggleSessionPicker,
  onClose,
  endControls,
}: {
  store: HostStore;
  currentSessionFile?: string;
  isSessionPickerOpen: boolean;
  onToggleSessionPicker: () => void;
  onClose: () => void;
  endControls: ReactNode;
}): ReactNode {
  return (
    <div className="omp-header-actions">
      <button
        type="button"
        className="omp-icon-button"
        aria-label={l10n.t("New tab")}
        title={l10n.t("New tab (⌘T)")}
        onClick={() => {
          // The host owns the tab layout.
          onClose();
          store.sendIntent({ kind: "runHostCommand", command: "newTab" });
        }}
      >
        <Icon name="add" />
      </button>
      <button
        type="button"
        className="omp-icon-button"
        aria-label={l10n.t("New session")}
        title={l10n.t("New session (⌘L): the current one stays in the session list")}
        onClick={() => {
          // Leave command execution and session lifecycle to the host.
          onClose();
          store.sendIntent({ kind: "runHostCommand", command: "newSession" });
        }}
      >
        <Icon name="clear-all" />
      </button>
      <ContainerToggle store={store} onClose={onClose} />
      <SessionControl
        store={store}
        currentSessionFile={currentSessionFile}
        isOpen={isSessionPickerOpen}
        onToggle={onToggleSessionPicker}
        onClose={onClose}
      />
      {endControls}
    </div>
  );
}
