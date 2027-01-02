// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/** How long panes and popups move when one opens or closes. */
export const MOTION_MS = 280;

/** The spare time that lets the last frame of a motion show. */
export const MOTION_MARGIN_MS = 50;

// What opens slows down into its place; what closes speeds up on its way out.
const EASE_OPEN = "cubic-bezier(0.16, 1, 0.3, 1)";
const EASE_CLOSE = "ease-in";

// Lists that can grow very long. Their rows out of sight are not worth copying.
const LONG_LISTS = ".omp-transcript-content, .omp-turn-flow";

/** A copied element and how far to scroll it once it is in the page. */
interface ScrolledCopy {
  readonly element: Element;
  readonly top: number;
}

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
 * Hiding a tab runs the same cleanups but keeps the popup, which then gets no copy. Neither does a
 * popup that goes away together with its conversation.
 *
 * @param popup the popup about to be removed, still in the page
 * @returns nothing
 */
export function slideOut(popup: HTMLElement): void {
  const place = popup.parentElement;
  if (!place || prefersReducedMotion() || popup.closest("[data-replacing]")) {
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
 * Copies an element as it looks now. Rows of a long list that are out of sight become empty boxes
 * of the same height, so copying a long conversation costs little more than copying what it shows.
 *
 * @param element the element to copy
 * @param bounds the visible area
 * @param scrolled collects the copies to scroll once they are in the page
 * @returns the copy
 */
function copyShown(element: Element, bounds: DOMRect, scrolled: ScrolledCopy[]): Element {
  // Without a long list inside, the browser copies the whole element at once.
  const isList = element.matches(LONG_LISTS);
  if (!isList && !element.querySelector(LONG_LISTS)) {
    const copy = element.cloneNode(true) as Element;
    const copied = [copy, ...copy.querySelectorAll("*")];
    for (const [index, source] of [element, ...element.querySelectorAll("*")].entries()) {
      if (source.scrollTop > 0) {
        scrolled.push({ element: copied[index]!, top: source.scrollTop });
      }
    }

    return copy;
  }

  // Otherwise copy level by level, down to the rows of the list.
  const copy = element.cloneNode(false) as Element;
  if (element.scrollTop > 0) {
    scrolled.push({ element: copy, top: element.scrollTop });
  }
  for (const child of element.childNodes) {
    if (!(child instanceof Element)) {
      copy.append(child.cloneNode(true));
      continue;
    }
    const rect = isList ? child.getBoundingClientRect() : undefined;
    if (rect && (rect.bottom < bounds.top || rect.top > bounds.bottom)) {
      // The styles hide an empty turn, so the box needs a child to keep its height.
      const box = child.cloneNode(false) as HTMLElement;
      box.style.height = `${rect.height}px`;
      box.append(document.createElement("div"));
      copy.append(box);
    } else {
      copy.append(copyShown(child, bounds, scrolled));
    }
  }

  return copy;
}

/**
 * Reads how far an element is moved right now, also in the middle of a motion.
 *
 * @param element the element to read
 * @returns its current translation
 */
function currentTranslate(element: Element): string {
  const { translate } = getComputedStyle(element);

  return !translate || translate === "none" ? "0 0" : translate;
}

/**
 * Slides between two conversations that one element shows in turn. Call it while the old one is
 * still drawn: a still copy of it, which nobody can reach, stays for the motion. A deeper view
 * slides in from the right over that copy; going back slides the copy out over the view under it.
 *
 * @param view the element about to show the other conversation
 * @param direction whether the other conversation is deeper, or the one to return to
 * @returns nothing
 */
export function slideView(view: HTMLElement, direction: "open" | "back"): void {
  const pane = view.parentElement;
  if (!pane || prefersReducedMotion()) {
    return;
  }

  // Make the copy unreachable. Its radio buttons must not join the groups of the real ones.
  const scrolled: ScrolledCopy[] = [];
  const copy = copyShown(view, view.getBoundingClientRect(), scrolled) as HTMLElement;
  copy.classList.add("omp-view-copy");
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  for (const input of copy.querySelectorAll("input[name]")) {
    input.removeAttribute("name");
  }

  // The view can still be on its way in, so the copy goes on from there and the view starts anew.
  const from = currentTranslate(view);
  for (const animation of view.getAnimations()) {
    animation.cancel();
  }

  const isOpening = direction === "open";
  if (isOpening) {
    // Opening again during the way back continues from where the view left last is. That copy is
    // the first one; older ones are further out, and would otherwise pass over the new view.
    const leaving = [...pane.querySelectorAll(":scope > .omp-view-copy[data-leaving]")];
    const start = leaving[0] ? currentTranslate(leaving[0]) : "100% 0";
    for (const old of leaving) {
      old.remove();
    }
    pane.append(copy);
    view.animate([{ translate: start }, { translate: "0 0" }], {
      duration: MOTION_MS,
      easing: EASE_OPEN,
    });
  } else {
    // An earlier copy still on its way out stays on top of this one.
    copy.setAttribute("data-leaving", "");
    view.after(copy);
  }
  copy.animate([{ translate: from }, { translate: isOpening ? "0 0" : "100% 0" }], {
    duration: MOTION_MS,
    easing: isOpening ? EASE_OPEN : EASE_CLOSE,
    fill: "forwards",
  });

  // React replaces the conversation before the next task runs. The popups that go away with it are
  // already part of the copy, so the mark tells them not to slide out on their own.
  view.setAttribute("data-replacing", "");
  setTimeout(() => view.removeAttribute("data-replacing"));

  // Only an element in the page can scroll.
  for (const { element, top } of scrolled) {
    element.scrollTop = top;
  }
  setTimeout(() => copy.remove(), MOTION_MS + MOTION_MARGIN_MS);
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
