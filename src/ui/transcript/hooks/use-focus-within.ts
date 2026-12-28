// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useEffect, useRef, useState, type FocusEvent } from "react";

/** Focus handlers for the element whose content is watched. */
interface FocusWithinProps {
  readonly onFocus: (event: FocusEvent<HTMLElement>) => void;
  readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
}

/**
 * Tracks whether keyboard focus is inside an element, so nothing hides a control in use.
 *
 * @param ignored selector of a direct child that stays on screen anyway, whose focus does not count
 * @returns whether focus is inside, and the handlers to put on the element
 */
export function useFocusWithin(ignored?: string): [boolean, FocusWithinProps] {
  const [isInside, setInside] = useState(false);
  const watched = useRef<HTMLElement>(null);

  // A focused control that leaves the page reports no blur, so look again after every render.
  useEffect(() => {
    if (isInside && !watched.current?.contains(document.activeElement)) {
      setInside(false);
    }
  });

  return [
    isInside,
    {
      onFocus: (event) => {
        watched.current = event.currentTarget;

        // Only the element's own child counts, not a match deeper inside.
        const isIgnored =
          ignored !== undefined &&
          [...event.currentTarget.children].some(
            (child) => child.matches(ignored) && child.contains(event.target),
          );
        setInside(!isIgnored);
      },
      onBlur: (event) => {
        // Switching to another window blurs the control but keeps it active, so it still counts.
        const element = event.currentTarget;
        if (!element.contains(event.relatedTarget) && event.target !== document.activeElement) {
          setInside(false);
        }
      },
    },
  ];
}
