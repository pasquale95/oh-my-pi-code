// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { memo, type ReactNode } from "react";
import type { ExtensionWidget } from "../../../protocol/host-state";
import type { HostStore } from "../../state/store";
import { useHostSnapshot } from "../../state/use-host-snapshot";

// Stable field list, so the subscription keeps its identity across renders.
const FIELDS = ["widgets"] as const;

/**
 * Shows the text widgets CLI extensions set on one side of the message box.
 *
 * @param store the authoritative host store supplying the widgets
 * @param placement the side of the message box to show
 * @returns one block per widget, or null when this side has none
 */
export const ExtensionWidgets = memo(function ExtensionWidgets({
  store,
  placement,
}: {
  store: HostStore;
  placement: ExtensionWidget["placement"];
}): ReactNode {
  // A widget without text is valid for omp, but it has nothing to show.
  const widgets = useHostSnapshot(store, FIELDS)?.widgets?.filter(
    (widget) => widget.placement === placement && widget.text !== "",
  );
  if (!widgets?.length) {
    return null;
  }

  // Each block takes focus, so the keyboard can scroll a long one.
  return (
    <div className="omp-widgets">
      {widgets.map((widget) => (
        <pre key={widget.key} className="omp-widget" tabIndex={0} aria-label={widget.key}>
          {widget.text}
        </pre>
      ))}
    </div>
  );
});
