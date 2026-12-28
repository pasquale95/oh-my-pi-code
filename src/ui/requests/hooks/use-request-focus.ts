// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useEffect, type RefObject } from "react";
import { usePaneEvents } from "../../components/hooks/use-pane-events";

/**
 * Manages where keyboard focus goes around one request card. When the card
 * appears in the focused pane, focus moves to its first control so it can be
 * answered from the keyboard, unless the user is typing: a text field that
 * already holds a draft keeps focus, so keystrokes are never redirected into
 * the card. A card in another pane never takes focus from the pane in use.
 * When the card goes away while it still held focus, focus returns to the
 * composer so the user can keep prompting. Focus the user moved elsewhere,
 * including into another pane, is left alone.
 *
 * @param root the card element
 * @param selector the control inside the card that takes focus first
 * @returns nothing
 */
export function useRequestFocus(root: RefObject<HTMLElement | null>, selector: string): void {
  const pane = usePaneEvents();

  useEffect(() => {
    const card = root.current;
    if (!card) {
      return;
    }

    // Resolve the conversation now: the card is detached by the time cleanup runs.
    const app = card.closest(".omp-app");

    // A text field with text in it means the user is mid-draft. Radios and checkboxes report a
    // value of "on" even when nothing is typed, so only real text controls count. The message box
    // is an editor without a value; it shows its placeholder exactly while it is empty.
    const active = document.activeElement;
    const isTextControl =
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement && (active.type === "text" || active.type === "search"));
    const isTyping = isTextControl
      ? active.value !== ""
      : active?.matches(".omp-composer-input") === true && !active.querySelector(".cm-placeholder");
    if (!isTyping && pane.focused()) {
      card.querySelector<HTMLElement>(selector)?.focus();
    }

    // Remember whether focus is still in the card. A control that is disabled or removed
    // fires no event, so the flag only changes when focus lands somewhere else.
    let held = card.contains(document.activeElement);
    const track = (event: FocusEvent) => {
      held = card.contains(event.target as Node);
    };
    document.addEventListener("focusin", track);

    // The card is gone: hand focus back to the composer if the card still held it and focus
    // has not already landed in another pane.
    return () => {
      document.removeEventListener("focusin", track);
      const active = document.activeElement;
      const elsewhere =
        active instanceof HTMLElement &&
        active !== document.body &&
        active.isConnected &&
        !app?.contains(active);
      if (held && !elsewhere) {
        app?.querySelector<HTMLElement>(".omp-composer-input")?.focus();
      }
    };
  }, [root, selector, pane]);
}
