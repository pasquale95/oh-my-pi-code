// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useLayoutEffect, type RefObject } from "react";
import { usePaneEvents } from "../../components/hooks/use-pane-events";
import { slideView } from "../../helpers/motion";
import type { HostStore } from "../../state/store";

/**
 * Slides the conversation when the user opens a subagent or goes back, and keeps the keyboard in
 * the new view.
 *
 * @param store the store that announces the navigation
 * @param appRoot the conversation's root element, which shows both views in turn
 * @returns nothing
 */
export function useViewSlide(store: HostStore, appRoot: RefObject<HTMLElement | null>): void {
  const pane = usePaneEvents();

  useLayoutEffect(
    () =>
      store.onNavigate((direction) => {
        const view = appRoot.current;
        if (!view) {
          return;
        }
        slideView(view, direction);

        // The clicked row or back arrow goes away with its view and takes the focus with it.
        setTimeout(() => {
          const active = document.activeElement;
          const isLost = !active || active === document.body || active.matches(".omp-pane");
          if (isLost && pane.focused() && document.hasFocus()) {
            view.querySelector<HTMLElement>(".omp-composer-input")?.focus({ preventScroll: true });
          }
        });
      }),
    [store, appRoot, pane],
  );
}
