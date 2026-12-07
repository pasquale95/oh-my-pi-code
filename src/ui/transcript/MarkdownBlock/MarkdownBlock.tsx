// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  useCallback,
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { useSyntaxThemeRevision } from "../rendering/highlight";
import { renderMarkdown } from "../rendering/markdown";

// Top-level blocks that own a copy button; a nested block belongs to its outer one.
const COPY_BLOCKS = "omp-mermaid, omp-code:not(omp-mermaid omp-code)";
// A block's own copy control; raw HTML inside a code block may carry other buttons.
const COPY_BUTTON = ":scope > :is(.omp-code-copy, .omp-mermaid-copy)";

/**
 * Renders text as sanitized markdown inside a single block.
 *
 * @param text the markdown source
 * @returns the rendered markdown block
 */
export function MarkdownBlock({ text }: { text: string }): ReactNode {
  // Render streamed text in the background so a slow parse skips stale text instead of blocking input.
  const deferredText = useDeferredValue(text);

  // Keep the HTML prop stable so unrelated updates preserve selection and embedded DOM state;
  // a theme change renders again so code takes the new colors.
  const syntaxThemeRevision = useSyntaxThemeRevision();
  const html = useMemo(
    () => ({ __html: renderMarkdown(deferredText) }),
    [deferredText, syntaxThemeRevision],
  );

  // A new ref callback per HTML runs its cleanup right before React swaps the DOM, the last moment
  // the old buttons exist. Without restoring afterwards, focus falls to the body and a keyboard
  // user loses their place every time streamed text arrives. Blocks are matched, not buttons: a
  // diagram's button may appear or move while its render settles, which shifts every later index.
  const container = useRef<HTMLDivElement | null>(null);
  const focused = useRef<{ button: Element; index: number } | null>(null);
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      container.current = node;

      return () => {
        // Remember the position, among the top-level blocks, of the block whose own copy control has focus.
        const active = document.activeElement;
        const block = active?.parentElement;
        const owned = block?.querySelector(COPY_BUTTON) === active;
        const blocks = Array.from(node?.querySelectorAll(COPY_BLOCKS) ?? []);
        const index = owned && block ? blocks.indexOf(block) : -1;
        focused.current = active && index >= 0 ? { button: active, index } : null;
      };
    },
    [html],
  );
  useLayoutEffect(() => {
    // Restore only when the swap removed the focused button and left focus on the body;
    // anywhere else the user moved it deliberately.
    const previous = focused.current;
    focused.current = null;
    const active = document.activeElement;
    if (previous && !previous.button.isConnected && (!active || active === document.body)) {
      // The reader may have scrolled away while the button kept focus; never scroll them back.
      const block = container.current?.querySelectorAll(COPY_BLOCKS)[previous.index];
      block?.querySelector<HTMLElement>(COPY_BUTTON)?.focus({ preventScroll: true });
    }
  }, [html]);

  // biome-ignore lint: sanitized by renderMarkdown (marked + DOMPurify) before it ever reaches innerHTML
  return <div ref={attach} dangerouslySetInnerHTML={html} />;
}
