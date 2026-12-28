// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PaneScopeContext } from "../../components/hooks/use-pane-events";
import { ConversationView, type WebviewSettings } from "../../ConversationView";
import type { HostStore } from "../../state/store";
import type { PaneRect, PaneSide } from "../helpers/pane-geometry";

/**
 * Moves keyboard focus into a pane that just became its tab's focused pane. The
 * message box is the natural target; a pane without one, such as a setup screen,
 * gets its first enabled button. A pane that already holds focus keeps its control.
 *
 * @param root the pane's wrapper element
 * @returns nothing
 */
function focusInsidePane(root: HTMLElement | null): void {
  if (!root || root.contains(document.activeElement)) {
    return;
  }
  // Without a composer, take the setup screen's action or hold focus on the pane itself.
  const target =
    root.querySelector<HTMLElement>(".omp-composer-input") ??
    root.querySelector<HTMLElement>(".omp-connection-setup button:not(:disabled)") ??
    root;
  target.focus({ preventScroll: true });
}

/**
 * One conversation's pane. The component keeps its place in the tree whatever the
 * split structure around it does, so the conversation inside is never remounted by
 * a split, a close or a resize: its draft and disclosures survive. It positions
 * itself by percentage, scopes page-wide listeners to itself, and reports a
 * deliberate click or focus to the host, once until the host answers. A pane without
 * the focus is folded, and stays so while a press that focuses it lasts. A closed pane
 * takes no input while it slides out.
 *
 * @param store the conversation's host store
 * @param settings display settings applied to the view
 * @param conversationId the conversation the pane shows
 * @param rect the pane's place as fractions of the tab's pane area
 * @param focusedId the conversation the host holds as the tab's focused pane
 * @param canClose whether the tab holds more than one pane
 * @param slidesFrom the side a new pane slides in from, while it does
 * @param slidesTo the side a closed pane slides out to, absent for an open pane
 * @returns the positioned pane with its conversation view
 */
export const PaneLeaf = memo(function PaneLeaf({
  store,
  settings,
  conversationId,
  rect,
  focusedId,
  canClose,
  slidesFrom,
  slidesTo,
}: {
  store: HostStore;
  settings: WebviewSettings;
  conversationId: string;
  rect: PaneRect;
  focusedId: string;
  canClose: boolean;
  slidesFrom?: PaneSide;
  slidesTo?: PaneSide;
}): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const focused = focusedId === conversationId;
  const wasFocused = useRef(false);
  // Set when this pane asked for focus itself, so the host's answer does not move focus again.
  const hasReported = useRef(false);
  // Set from the press on an unfocused pane until its release.
  const [isHeld, setHeld] = useState(false);
  const isFolded = !focused || isHeld;
  const scope = useMemo(() => ({ root, focused, canClose }), [focused, canClose]);
  // The same element between renders, so geometry changes never render the conversation.
  const view = useMemo(
    () => <ConversationView store={store} settings={settings} />,
    [store, settings],
  );

  // Take keyboard focus when the host moves the tab's focus here, not when this pane asked for it.
  useEffect(() => {
    const gained = focused && !wasFocused.current;
    wasFocused.current = focused;
    const isSelfReported = hasReported.current;
    hasReported.current = false;
    if (gained && !isSelfReported) {
      focusInsidePane(root.current);
    }
  }, [focused, focusedId]);

  // A folded composer shows the start of a long draft, not the middle of a scrolled one. The
  // styles keep it whole while a popover is open or omp records, so watch when it really folds.
  useLayoutEffect(() => {
    const input = root.current?.querySelector(".omp-input-wrap .cm-scroller");
    if (!isFolded || !input || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      // Only the folded box hides its overflow.
      if (getComputedStyle(input).overflowY === "hidden") {
        input.scrollTop = 0;
      }
    });
    observer.observe(input);

    return () => observer.disconnect();
  }, [isFolded]);

  // Keep a pressed pane folded until the pointer is released, so what is pressed does not move away
  // before the click lands.
  useEffect(() => {
    if (!isHeld) {
      return;
    }
    const press = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const release = () => {
      // The click follows the release, so the pane opens only after it.
      timer = setTimeout(() => setHeld(false));
    };

    // A native menu opened by the press takes the release with it, but blurs the window.
    for (const event of ["pointerup", "pointercancel", "blur"]) {
      window.addEventListener(event, release, { signal: press.signal });
    }

    return () => {
      press.abort();
      clearTimeout(timer);
    };
  }, [isHeld]);

  // A press or focus inside an unfocused pane asks the host to focus it.
  const report = () => {
    if (!focused && !hasReported.current) {
      hasReported.current = true;
      store.sendIntent({ kind: "focusPane" });
    }
  };

  return (
    <div
      ref={root}
      className="omp-pane"
      tabIndex={-1}
      data-focused={focused}
      data-folded={isFolded}
      data-slides-from={slidesFrom}
      data-slides-to={slidesTo}
      inert={slidesTo !== undefined}
      style={{
        left: `${rect.x * 100}%`,
        top: `${rect.y * 100}%`,
        width: `${rect.w * 100}%`,
        height: `${rect.h * 100}%`,
      }}
      onPointerDownCapture={() => {
        if (!focused) {
          setHeld(true);
        }
        // A click on transcript text must not leave keyboard input in another pane.
        if (!root.current?.contains(document.activeElement)) {
          root.current?.focus({ preventScroll: true });
        }
        report();
      }}
      onFocusCapture={report}
    >
      <PaneScopeContext value={scope}>{view}</PaneScopeContext>
    </div>
  );
});
