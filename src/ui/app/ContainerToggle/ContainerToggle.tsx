// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";
import { selectContainerToggle } from "../helpers/container-toggle";

/**
 * Switches the tab between running omp on the host and in a container. Its icon shows the
 * mode a click switches to: the package for a container, the shell for the host. The click
 * asks the host to relaunch in that mode with a clean session.
 *
 * @param store the destination for the intent and source of the tab's mode
 * @param onClose closes header popovers before the intent is sent
 * @returns the toggle button, or nothing when the mode cannot be changed
 */
export function ContainerToggle({
  store,
  onClose,
}: {
  store: HostStore;
  onClose: () => void;
}): ReactNode {
  const { isVisible, isEnabled } = useHostSelector(store, selectContainerToggle);
  if (!isVisible) {
    return null;
  }
  const label = isEnabled
    ? l10n.t("Running in a container. Click to run omp on host")
    : l10n.t("Running on host. Click to run omp in a container");

  return (
    <button
      type="button"
      className="omp-icon-button"
      aria-label={label}
      title={label}
      onClick={() => {
        // The host owns the relaunch and refuses it once the session is no longer clean.
        onClose();
        store.sendIntent({ kind: "setContainerMode", enabled: !isEnabled });
      }}
    >
      <Icon name={isEnabled ? "terminal-bash" : "package"} />
    </button>
  );
}
