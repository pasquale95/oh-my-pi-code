// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { slideOut } from "../../helpers/motion";
import { usePaneEvents } from "./use-pane-events";

// First control a keyboard user can start from; rows marked tabindex=-1 are managed by the popover.
const FOCUSABLE = 'input:not(:disabled), button:not(:disabled):not([tabindex="-1"])';

/**
 * Gives a click-opened popover the shared keyboard and dismissal behavior.
 *
 * The control that had focus when the popover first rendered is its trigger. The popover moves
 * focus inside on open, closes on Escape, on a pointer press outside it and its trigger, and when
 * focus leaves both. Escape returns focus to the trigger; a pick can send it to the composer.
 * A popover opened without taking focus also closes on Escape or typing in its trigger.
 * When the owner unmounts it, it slides back out.
 *
 * @param onClose asks the owner to unmount the popover
 * @param takeFocus whether opening moves focus inside the popover
 * @returns `ref` for the popover's root element (give it `tabIndex={-1}`) and `close` to dismiss with focus handling
 */
export function usePopover<T extends HTMLElement>(
  onClose: () => void,
  takeFocus = true,
): {
  ref: RefObject<T | null>;
  close: (focusTarget?: "trigger" | "composer") => void;
} {
  const ref = useRef<T>(null);
  const pane = usePaneEvents();
  const [trigger] = useState(() =>
    document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null,
  );
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  /**
   * Moves focus to the trigger or the composer, then closes.
   *
   * @param focusTarget where focus lands after closing
   */
  const close = useCallback(
    (focusTarget: "trigger" | "composer" = "trigger") => {
      const target =
        focusTarget === "composer"
          ? ref.current?.closest(".omp-app")?.querySelector<HTMLElement>(".omp-composer-input")
          : trigger;
      target?.focus();
      onCloseRef.current();
    },
    [trigger],
  );

  // A layout cleanup still finds the popover in the page.
  useLayoutEffect(() => {
    const root = ref.current;

    return () => {
      if (root) {
        slideOut(root);
      }
    };
  }, []);

  useEffect(() => {
    const root = ref.current;
    if (!root) {
      return;
    }

    // Put focus inside unless the popover already claimed it or leaves focus in its trigger.
    if (
      takeFocus &&
      (pane.focused() || pane.owns(document.activeElement)) &&
      !root.contains(document.activeElement)
    ) {
      (root.querySelector<HTMLElement>(FOCUSABLE) ?? root).focus();
    }

    // A click or focus on a toggle trigger, one that announces its popover, is left to its own
    // toggle; any other trigger, such as the composer, is outside, so clicking it dismisses the popover.
    const isInside = (node: EventTarget | null): boolean =>
      node instanceof Node &&
      (root.contains(node) ||
        (takeFocus &&
          Boolean(trigger?.hasAttribute("aria-haspopup")) &&
          Boolean(trigger?.contains(node))));

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        close();
      }
    };
    // A press or focus landing outside the popover and its trigger dismisses it, unless it is
    // inside another pane; a window blur fires neither.
    const dismissOutside = (event: Event) => {
      if (!isInside(event.target) && pane.reacts(event.target)) {
        onCloseRef.current();
      }
    };
    // Without focus, Escape, Enter and typing reach the trigger. Escape must not also act
    // there; Enter still does its own job, such as sending the composer's message.
    const onTriggerKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.target !== trigger) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === "Enter") {
        onCloseRef.current();
      }
    };
    const onTriggerInput = (event: Event) => {
      if (event.target === trigger) {
        onCloseRef.current();
      }
    };

    root.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("focusin", dismissOutside);
    if (!takeFocus) {
      document.addEventListener("keydown", onTriggerKeyDown, true);
      document.addEventListener("input", onTriggerInput);
    }

    return () => {
      root.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("focusin", dismissOutside);
      document.removeEventListener("keydown", onTriggerKeyDown, true);
      document.removeEventListener("input", onTriggerInput);
    };
  }, [close, trigger, takeFocus, pane]);

  return { ref, close };
}
