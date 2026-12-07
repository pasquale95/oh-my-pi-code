// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";

/**
 * Opens the extension's settings in the editor. Every header offers it,
 * whichever conversation is on screen.
 *
 * @param store the destination for the host command
 * @param onClose closes header popovers before the command runs
 * @returns the settings button
 */
export function SettingsButton({
  store,
  onClose,
}: {
  store: HostStore;
  onClose: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      className="omp-icon-button"
      aria-label={l10n.t("Settings")}
      title={l10n.t("Settings")}
      onClick={() => {
        onClose();
        store.sendIntent({ kind: "runHostCommand", command: "openSettings" });
      }}
    >
      <Icon name="gear" />
    </button>
  );
}
