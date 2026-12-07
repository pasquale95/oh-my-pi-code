// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { createContext, useContext, useMemo, useRef, type RefObject } from "react";

/** What one visible conversation pane tells its descendants about itself. */
export interface PaneScope {
  // The element that wraps exactly this pane's conversation.
  readonly root: RefObject<HTMLDivElement | null>;
  // Whether this pane is its tab's focused pane.
  readonly focused: boolean;
  // Whether the tab holds more than one pane, so this one can be closed on its own.
  readonly canClose: boolean;
}

/** Scope of the enclosing pane; absent when a conversation is rendered on its own. */
export const PaneScopeContext = createContext<PaneScope | undefined>(undefined);

interface PaneEvents {
  // Whether a target lies inside this pane.
  readonly owns: (target: EventTarget | null) => boolean;
  // Whether an event at a target is this pane's to handle.
  readonly reacts: (target: EventTarget | null) => boolean;
  // Whether this pane is the tab's focused pane.
  readonly focused: () => boolean;
}

/**
 * Decides which page-wide events one pane may react to.
 *
 * Two visible panes share one document, so a page-wide listener would fire in both. An event
 * inside this pane is always its own, even before the host reports the focus change. An event
 * inside another pane is never its own. Any other event, on the window or on chrome outside
 * every pane, belongs to the focused pane only. Without an enclosing pane everything is its own.
 * The returned functions keep their identity, so they never re-run an effect.
 *
 * @returns predicates over event targets and the current focus
 */
export function usePaneEvents(): PaneEvents {
  const scope = useContext(PaneScopeContext);
  const latest = useRef(scope);
  latest.current = scope;

  return useMemo(() => {
    const owns = (target: EventTarget | null): boolean =>
      !latest.current ||
      (target instanceof Node && Boolean(latest.current.root.current?.contains(target)));

    const reacts = (target: EventTarget | null): boolean => {
      if (!latest.current || owns(target)) {
        return true;
      }
      // Pane wrappers also own loading views and their empty margins.
      const element =
        target instanceof Element ? target : target instanceof Node ? target.parentElement : null;

      return !element?.closest(".omp-pane, .omp-app") && latest.current.focused;
    };

    return { owns, reacts, focused: () => latest.current?.focused ?? true };
  }, []);
}
