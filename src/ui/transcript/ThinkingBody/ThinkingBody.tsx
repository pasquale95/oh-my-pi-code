// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  ExpandCollapseButton,
  type ExpandableSection,
} from "../ExpandCollapseButton/ExpandCollapseButton";
import { thinkingSteps } from "../helpers/thinking-steps";
import { MarkdownBlock } from "../MarkdownBlock/MarkdownBlock";

/**
 * Renders Markdown in a window of a few lines: while streaming the newest
 * lines cascade in at the bottom. As soon as the text outgrows the window,
 * an expand control reveals the full text, even while it still streams.
 * Reasoning is drawn as steps along a line; other text sits in a card.
 *
 * @param text the Markdown to show
 * @param running whether the text is still streaming
 * @param section what the window holds, named in the expand control's accessible label
 * @param previewLines lines the window shows, or null to always show the full text
 * @returns the capped card with its expand control
 */
export function ThinkingBody({
  text,
  running,
  section,
  previewLines = 5,
}: {
  text: string;
  running: boolean;
  section: ExpandableSection;
  previewLines?: number | null;
}): ReactNode {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const isThought = section === "thinking";
  const steps = useMemo(() => (isThought ? thinkingSteps(text) : [text]), [isThought, text]);

  // Compare the natural content height against the clipped window; the
  // observer re-checks when the viewport resizes or late media renders.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const measure = () => {
      if (!expanded) {
        setHasMore(viewport.scrollHeight > viewport.clientHeight + 1);
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [text, running, expanded]);

  return (
    <div className="omp-thinking-body" data-thought={isThought || undefined}>
      <div
        className="omp-thinking-viewport"
        data-expanded={previewLines === null || expanded}
        data-clipped={(hasMore && !expanded) || undefined}
        style={{ "--omp-thinking-preview-lines": previewLines ?? 0 } as CSSProperties}
        ref={viewportRef}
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
      {previewLines !== null && (expanded || hasMore) ? (
        <div className="omp-card-actions">
          <ExpandCollapseButton
            expanded={expanded}
            section={section}
            onToggle={() => setExpanded(!expanded)}
          />
        </div>
      ) : null}
    </div>
  );
}
