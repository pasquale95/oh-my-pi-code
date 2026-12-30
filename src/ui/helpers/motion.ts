// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/** How long panes and popups move when one opens or closes. */
export const MOTION_MS = 280;

/** The spare time that lets the last frame of a motion show. */
export const MOTION_MARGIN_MS = 50;

/**
 * Tells whether the system asks for reduced motion.
 *
 * @returns true when nothing may slide
 */
export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Lets a popup slide back out although React removes it at once. A still copy takes its place,
 * out of reach of the pointer, the keyboard and screen readers, and leaves when the motion ends.
 * Hiding a tab runs the same cleanups but keeps the popup, which then gets no copy.
 *
 * @param popup the popup about to be removed, still in the page
 * @returns nothing
 */
export function slideOut(popup: HTMLElement): void {
  const place = popup.parentElement;
  if (!place || prefersReducedMotion()) {
    return;
  }

  // Start where the popup is now, because it can close before it has fully opened.
  const hidden = getComputedStyle(popup).getPropertyValue("--omp-floating-hidden");
  const copy = popup.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  copy.style.setProperty("--omp-floating-hidden", hidden);

  // A copy forgets how far its lists were scrolled, and can scroll only once it is in the page.
  const copied = [copy, ...copy.querySelectorAll("*")];
  const scrolled = [popup, ...popup.querySelectorAll("*")].flatMap((element, index) =>
    element.scrollTop > 0 ? [{ element: copied[index]!, top: element.scrollTop }] : [],
  );

  // React has finished its update here, but nothing is drawn yet, so the swap is never seen.
  // When the whole pane is gone there is nothing left to slide.
  queueMicrotask(() => {
    if (popup.isConnected || !place.isConnected) {
      return;
    }

    // The copy goes first, so a popup that opens in the same moment lies on top of it.
    place.prepend(copy);
    for (const { element, top } of scrolled) {
      element.scrollTop = top;
    }

    // Reading the style settles the start position, so the change after it plays as a transition.
    void getComputedStyle(copy).translate;
    copy.style.removeProperty("--omp-floating-hidden");
    copy.setAttribute("data-closing", "");

    // End by time, because a hidden tab never reports the end of a transition.
    setTimeout(() => copy.remove(), MOTION_MS + MOTION_MARGIN_MS);
  });
}

/**
 * Ref for a popup's root element that slides it out when React removes it.
 *
 * @param popup the mounted popup
 * @returns the cleanup React runs just before it removes the element
 */
export function slideOutRef(popup: HTMLElement | null): (() => void) | undefined {
  return popup ? () => slideOut(popup) : undefined;
}
