// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  ExpandCollapseButton,
  type ExpandableSection,
} from "../ExpandCollapseButton/ExpandCollapseButton";
import { thinkingSteps } from "../helpers/thinking-steps";
import { MarkdownBlock } from "../MarkdownBlock/MarkdownBlock";

/**
 * Renders Markdown in a window of a few lines: while text can still arrive the
 * newest lines cascade in at the bottom. As soon as the text outgrows the window,
 * an expand control reveals the full text, even while it still streams.
 * Reasoning is drawn as steps along a line in a window that scrolls and fades at
 * the edges that hide text; other text sits in a card.
 *
 * @param texts the Markdown texts to show, each starting a step of its own
 * @param isFollowing whether the window stays at the newest line
 * @param section what the window holds, named in the expand control's accessible label
 * @param previewLines lines the window shows, or null to always show the full text
 * @param expanded whether the full text shows instead of the window
 * @param onExpandedChange called with the state the reader chose
 * @returns the capped card with its expand control
 */
export const ThinkingBody = memo(function ThinkingBody({
  texts,
  isFollowing = false,
  section,
  previewLines = 5,
  expanded,
  onExpandedChange,
}: {
  texts: readonly string[];
  isFollowing?: boolean;
  section: ExpandableSection;
  previewLines?: number | null;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}): ReactNode {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  // How far down the reader was after leaving the newest line, or 0 while the window follows it.
  const readingOffset = useRef(0);
  const wasFollowing = useRef(isFollowing);
  const [hiddenSide, setHiddenSide] = useState<"above" | "below" | "both">();
  const isThought = section === "thinking";
  const steps = useMemo(
    () => (isThought ? texts.flatMap(thinkingSteps) : texts),
    [isThought, texts],
  );

  // Find the edges that hide text. A window that follows the newest line counts its scroll offset
  // back from the bottom, as a negative number. A window in a turn the browser skips waits, because
  // reading its layout would draw that whole turn; the observer below measures it once it is near.
  const measure = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport?.checkVisibility({ contentVisibilityAuto: true })) {
      return;
    }

    // The full text hides nothing, so compare it with the height the window would have.
    if (expanded) {
      const cap = parseFloat(getComputedStyle(viewport).getPropertyValue("--omp-thinking-cap"));
      const fits = viewport.scrollHeight <= cap + 1;
      setHiddenSide(fits ? undefined : "below");

      return;
    }
    const hidden = viewport.scrollHeight - viewport.clientHeight;
    const above = isFollowing ? hidden + viewport.scrollTop : viewport.scrollTop;
    readingOffset.current = isFollowing && viewport.scrollTop < -1 ? above : 0;
    const isAbove = hidden > 1 && above >= 1;
    const isBelow = hidden > 1 && hidden - above >= 1;
    setHiddenSide(isAbove && isBelow ? "both" : isAbove ? "above" : isBelow ? "below" : undefined);
  }, [expanded, isFollowing]);

  // A window that stops following starts over at its first line, unless the reader scrolled in it.
  // One that never followed is left alone, as moving it would draw its turn on every tab switch.
  useLayoutEffect(() => {
    if (wasFollowing.current && !isFollowing) {
      viewportRef.current!.scrollTop = readingOffset.current;
    }
    wasFollowing.current = isFollowing;
  }, [isFollowing]);

  // Check again when the window resizes, or when its content does because text rendered late. A new
  // preview size resizes nothing while the full text shows.
  useEffect(() => {
    measure();
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(viewport.firstElementChild!);

    return () => observer.disconnect();
  }, [texts, measure, previewLines]);

  // Only reasoning scrolls inside its window; other text is cut there.
  const scrolls = isThought && !expanded && hiddenSide !== undefined;

  return (
    <div className="omp-thinking-body" data-thought={isThought || undefined}>
      <div
        className="omp-thinking-viewport"
        // The keyboard scrolls a window that hides text once it has focus.
        tabIndex={scrolls ? 0 : undefined}
        role={scrolls ? "group" : undefined}
        aria-label={scrolls ? l10n.t("Thinking") : undefined}
        data-expanded={previewLines === null || expanded}
        data-follows={isFollowing || undefined}
        data-hides={expanded ? undefined : hiddenSide}
        style={{ "--omp-thinking-preview-lines": previewLines ?? 0 } as CSSProperties}
        ref={viewportRef}
        onScroll={measure}
      >
        {/* One wrapper keeps the steps in order when the window pins its newest line. */}
        <div>
          {steps.map((step, index) => (
            <div className="omp-thought-step" key={index}>
              <MarkdownBlock text={step} />
            </div>
          ))}
        </div>
      </div>
      {previewLines !== null && hiddenSide ? (
        <div className="omp-card-actions">
          <ExpandCollapseButton
            expanded={expanded}
            section={section}
            onToggle={() => onExpandedChange(!expanded)}
          />
        </div>
      ) : null}
    </div>
  );
});
