// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useContext, type ReactNode } from "react";
import { PaneScopeContext } from "../../components/hooks/use-pane-events";
import { Icon } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";

/**
 * Splits the conversation's pane right or down, and closes it when its tab holds other panes.
 *
 * @param store the conversation whose pane changes
 * @param onClose closes header popovers before the command runs
 * @param children the controls placed between the split controls and the close control
 * @returns split controls, the given controls, and a close control when the tab has several panes
 */
export function PaneActions({
  store,
  onClose,
  children,
}: {
  store: HostStore;
  onClose: () => void;
  children: ReactNode;
}): ReactNode {
  // Closing the lone pane stays available through the command and the tab strip.
  const canClose = useContext(PaneScopeContext)?.canClose === true;

  return (
    <>
      <button
        type="button"
        className="omp-icon-button"
        aria-label={l10n.t("Split right")}
        title={l10n.t("Split right (⌘D)")}
        onClick={() => {
          onClose();
          store.sendIntent({ kind: "runHostCommand", command: "splitRight" });
        }}
      >
        <Icon name="split-horizontal" />
      </button>
      <button
        type="button"
        className="omp-icon-button"
        aria-label={l10n.t("Split down")}
        title={l10n.t("Split down (⌘⇧D)")}
        onClick={() => {
          onClose();
          store.sendIntent({ kind: "runHostCommand", command: "splitDown" });
        }}
      >
        <Icon name="split-vertical" />
      </button>
      {children}
      {canClose ? (
        <button
          type="button"
          className="omp-icon-button"
          aria-label={l10n.t("Close pane")}
          title={l10n.t("Close pane (⌘W)")}
          onClick={() => {
            onClose();
            store.sendIntent({ kind: "runHostCommand", command: "closePane" });
          }}
        >
          <Icon name="close" />
        </button>
      ) : null}
    </>
  );
}
