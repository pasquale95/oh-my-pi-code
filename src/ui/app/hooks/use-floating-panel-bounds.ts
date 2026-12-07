// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useLayoutEffect, type RefObject } from "react";

// Leave room for controls and a few rows after the gap and pane inset.
const MIN_ANCHORED_SPACE = 112;

/**
 * Gives the header and composer floating panels the available height in their pane.
 * When the anchored space is too short, the panel can overlap its anchor inside the pane.
 *
 * @param appRef the conversation root that contains both anchors
 * @param mounted whether the conversation root is rendered
 */
export function useFloatingPanelBounds(
  appRef: RefObject<HTMLDivElement | null>,
  mounted: boolean,
): void {
  useLayoutEffect(() => {
    const app = appRef.current;
    if (!mounted || !app || typeof ResizeObserver === "undefined") {
      return;
    }
    const pane = app.closest(".omp-pane") ?? app;
    let header: HTMLElement | null;
    let composer: HTMLElement | null;

    /** Measures both anchors before updating their shared floating styles. */
    const update = () => {
      const bounds = pane.getBoundingClientRect();
      const headerRect = header?.getBoundingClientRect();
      const composerRect = composer?.getBoundingClientRect();
      if (header && headerRect) {
        const start = headerRect.top + header.clientTop;
        setBounds(
          header,
          bounds.bottom - start - header.clientHeight,
          bounds.height,
          bounds.top - start,
        );
      }
      if (composer && composerRect) {
        const end = composerRect.top + composer.clientTop + composer.clientHeight;
        setBounds(
          composer,
          end - composer.clientHeight - bounds.top,
          bounds.height,
          end - bounds.bottom,
        );
      }
    };

    // A sibling can move the dock in a cramped pane without resizing the dock itself.
    const sizes = new ResizeObserver(update);
    /** Watches the current anchors and their in-flow siblings, including after a session change. */
    const observe = () => {
      header = app.querySelector(":scope > .omp-header");
      composer = app.querySelector(":scope > .omp-composer");
      sizes.disconnect();
      sizes.observe(pane);
      for (const child of app.children) {
        sizes.observe(child, { box: "border-box" });
      }
      update();
    };
    const children = new MutationObserver(observe);
    children.observe(app, { childList: true });
    observe();

    return () => {
      children.disconnect();
      sizes.disconnect();
    };
  }, [appRef, mounted]);
}

/**
 * Sizes a floating panel to the space next to its anchor, or to the pane when that space is short.
 *
 * @param anchor the header or composer that positions its panels
 * @param space available height next to the anchor, before gaps
 * @param paneHeight full height of the containing pane
 * @param overlayOffset distance to the pane edge, relative to the anchor's padding edge
 */
function setBounds(
  anchor: HTMLElement,
  space: number,
  paneHeight: number,
  overlayOffset: number,
): void {
  // Keep the current anchor if it leaves room; otherwise align to the pane's opposite edge.
  if (space < MIN_ANCHORED_SPACE) {
    anchor.style.setProperty("--omp-floating-offset", `${overlayOffset}px`);
    anchor.style.setProperty("--omp-floating-room", `${paneHeight}px`);
  } else {
    anchor.style.removeProperty("--omp-floating-offset");
    anchor.style.setProperty("--omp-floating-room", `${space}px`);
  }
}
