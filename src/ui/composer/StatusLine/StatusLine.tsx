// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useLayoutEffect, useMemo, useState, type ReactNode, type RefObject } from "react";
import type { HostStore } from "../../state/store";
import { useHostSnapshot } from "../../state/use-host-snapshot";

// Stable field list, so the subscription keeps its identity across renders.
const FIELDS = ["statusLine"] as const;
const NO_TEXTS: readonly string[] = [];

/**
 * Reads the status texts CLI extensions set that have something to show.
 *
 * @param store the authoritative host store supplying the status texts
 * @returns the non-empty texts in the order their keys first arrived
 */
export function useStatusTexts(store: HostStore): readonly string[] {
  // An empty text is a valid entry for omp, but it has nothing to show.
  const texts = useHostSnapshot(store, FIELDS)?.statusLine;

  return useMemo(() => (texts ?? NO_TEXTS).filter((text) => text !== ""), [texts]);
}

/**
 * Decides whether the status texts fit in the free space between the dock's
 * controls, or must move to their own line so the controls keep their room.
 *
 * @param space the dock's free space, which grows and shrinks with the controls and never with the texts
 * @param line the rendered status line, wherever it currently sits
 * @param texts the texts shown, so a change measures again
 * @returns true when the texts need their own line
 */
export function useStatusLineWraps(
  space: RefObject<HTMLElement | null>,
  line: RefObject<HTMLElement | null>,
  texts: readonly string[],
): boolean {
  const [wraps, setWraps] = useState(false);

  useLayoutEffect(() => {
    const free = space.current;
    if (!free || texts.length === 0) {
      return;
    }

    // Inline entries keep their full width even when clipped, so their span is the texts' natural width.
    const measure = () => {
      const first = line.current?.firstElementChild;
      const last = line.current?.lastElementChild;
      if (!first || !last) {
        return;
      }
      const width = last.getBoundingClientRect().right - first.getBoundingClientRect().left;
      setWraps(width > free.clientWidth);
    };
    measure();

    // The free space changes with the window and with controls that appear or go.
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(free);

    return () => observer.disconnect();
  }, [space, line, texts, wraps]);

  return wraps;
}

/**
 * Shows the status texts CLI extensions set on one line, cut with an ellipsis when too long.
 *
 * @param texts the texts to show, in order
 * @param lineRef receives the line element, so the dock can measure it
 * @param below whether the line sits on its own row under the dock's controls
 * @returns the status line
 */
export function StatusLine({
  texts,
  lineRef,
  below = false,
}: {
  texts: readonly string[];
  lineRef: RefObject<HTMLDivElement | null>;
  below?: boolean;
}): ReactNode {
  return (
    <div
      ref={lineRef}
      className={below ? "omp-status-line omp-status-line-below" : "omp-status-line"}
      title={texts.join("\n")}
    >
      {texts.map((text, index) => (
        <span key={index} className="omp-status-line-entry">
          {text}
        </span>
      ))}
    </div>
  );
}
