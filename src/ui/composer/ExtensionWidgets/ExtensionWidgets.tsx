// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ExtensionWidget } from "../../../protocol/host-state";
import { Icon } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";
import { useHostSnapshot } from "../../state/use-host-snapshot";

// Stable field list, so the subscription keeps its identity across renders.
const FIELDS = ["widgets"] as const;

/**
 * Shows one widget, which the user can minimize to a single row when it takes more than that.
 *
 * @param widget the widget to show; its text is not blank
 * @returns the widget's block
 */
function WidgetBlock({ widget }: { widget: ExtensionWidget }): ReactNode {
  const textRef = useRef<HTMLPreElement | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [hasMoreRows, setHasMoreRows] = useState(false);

  // Count the rows on screen instead of the lines, because one long line can wrap over many rows.
  useLayoutEffect(() => {
    const element = textRef.current;
    if (!element || minimized) {
      return;
    }
    const measure = () => {
      const rowHeight = parseFloat(getComputedStyle(element).lineHeight);
      setHasMoreRows(element.scrollHeight > rowHeight * 1.5);
    };
    measure();

    // Wrapping changes with the width of the pane.
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);

    return () => observer.disconnect();
  }, [widget.text, minimized]);

  // The open text takes focus, so the keyboard can scroll a long one.
  const toggleName = minimized ? l10n.t("Expand widget") : l10n.t("Collapse widget");
  return (
    <div className="omp-widget">
      <pre
        ref={textRef}
        className={minimized ? "omp-widget-text omp-widget-text-minimized" : "omp-widget-text"}
        role="region"
        aria-label={widget.key}
        tabIndex={minimized ? undefined : 0}
      >
        {minimized ? widget.text.trim().split("\n", 1)[0] : widget.text}
      </pre>
      {minimized || hasMoreRows ? (
        <button
          type="button"
          className="omp-icon-button"
          aria-label={toggleName}
          title={toggleName}
          aria-expanded={!minimized}
          onClick={() => setMinimized(!minimized)}
        >
          <Icon name={minimized ? "chevron-right" : "chevron-down"} />
        </button>
      ) : null}
    </div>
  );
}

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
  // A widget with only blank lines is valid for omp, but it has nothing to show.
  const widgets = useHostSnapshot(store, FIELDS)?.widgets?.filter(
    (widget) => widget.placement === placement && widget.text.trim() !== "",
  );
  if (!widgets?.length) {
    return null;
  }

  return (
    <div className="omp-widgets">
      {widgets.map((widget) => (
        <WidgetBlock key={widget.key} widget={widget} />
      ))}
    </div>
  );
});
