// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useEffect } from "react";
import { usePaneEvents } from "../../components/hooks/use-pane-events";

/**
 * Restores the last focused control after the webview regains focus without replacing text selection.
 * In a pane, only controls inside that pane are remembered, and only the tab's focused pane restores.
 *
 * @returns nothing
 */
export function useFocusRestoration(): void {
  const pane = usePaneEvents();

  // A focused pane wrapper is no control, like the empty document after a click on text.
  const isEmpty = (element: Element | null): boolean =>
    element === document.body ||
    element === document.documentElement ||
    element?.classList.contains("omp-pane") === true;

  useEffect(() => {
    let lastFocused =
      document.activeElement instanceof HTMLElement && pane.owns(document.activeElement)
        ? document.activeElement
        : undefined;

    // Remembers deliberate focus changes without replacing a control with the document body.
    const rememberFocus = (event: FocusEvent): void => {
      const target = event.target;
      if (target instanceof HTMLElement && !isEmpty(target) && pane.owns(target)) {
        lastFocused = target;
      }
    };

    // Restores focus only when no control or selected text already owns it. The message box keeps
    // its own selection without focus, and gets it back together with the focus.
    const restoreFocus = (): void => {
      const selection = window.getSelection();
      if (
        pane.focused() &&
        isEmpty(document.activeElement) &&
        lastFocused?.isConnected &&
        (selection?.isCollapsed !== false ||
          (lastFocused.contains(selection.anchorNode) && lastFocused.contains(selection.focusNode)))
      ) {
        lastFocused.focus({ preventScroll: true });
      }
    };

    document.addEventListener("focusin", rememberFocus);
    window.addEventListener("focus", restoreFocus);

    // Release both listeners when this webview's app unmounts.
    return () => {
      document.removeEventListener("focusin", rememberFocus);
      window.removeEventListener("focus", restoreFocus);
    };
  }, [pane]);
}
