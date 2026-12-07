// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  useEffect,
  useRef,
  type Dispatch,
  type KeyboardEvent,
  type RefObject,
  type SetStateAction,
} from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { HostStore } from "../../state/store";
import { contentToText } from "../../transcript/helpers/content-to-text";
import { withoutAttachedFiles } from "../../transcript/helpers/user-message";

/**
 * Lists distinct user prompts in their latest order, newest first.
 *
 * @param entries the current session's displayed transcript
 * @returns non-empty prompt text without image content
 */
function promptHistory(entries: HostSnapshot["entries"]): string[] {
  // Reverse traversal keeps the newest occurrence of each prompt.
  const prompts = new Set<string>();
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry?.type === "message" && entry.message.role === "user") {
      const text = withoutAttachedFiles(contentToText(entry.message.content)).trim();
      if (text) {
        prompts.add(text);
      }
    }
  }

  return [...prompts];
}

/**
 * Recalls session prompts with plain arrows after starting from an empty composer.
 * Edits end recall; recalled text does not activate completion palettes.
 *
 * @param store the store supplying the current session transcript
 * @param text the current draft
 * @param setText replaces the draft without detecting completion triggers
 * @param textareaRef the input whose caret follows recalled text
 * @param enabled whether the main chat is on screen
 * @returns a key handler reporting whether history consumed the event
 */
export function usePromptHistory(
  store: HostStore,
  text: string,
  setText: Dispatch<SetStateAction<string>>,
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  enabled: boolean,
): (event: KeyboardEvent<HTMLTextAreaElement>) => boolean {
  // Only the last recalled text is local; the store remains the history source.
  const recalled = useRef<string | undefined>(undefined);
  const sessionId = store.getSnapshot()?.sessionState?.sessionId;
  useEffect(() => {
    recalled.current = undefined;
  }, [enabled, sessionId]);
  useEffect(() => {
    if (text !== recalled.current) {
      recalled.current = undefined;
    }
  }, [text]);

  /**
   * Navigates prompt history without taking editing or modified arrow keys.
   *
   * @param event the composer's keyboard event
   * @returns whether the arrow belongs to history navigation
   */
  const onHistoryKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    // Modified arrows retain their selection, thinking and pane shortcuts.
    if (
      !enabled ||
      event.shiftKey ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      (event.key !== "ArrowUp" && event.key !== "ArrowDown")
    ) {
      return false;
    }
    const navigating = recalled.current !== undefined && text === recalled.current;
    if (!navigating && (text !== "" || event.key === "ArrowDown")) {
      return false;
    }

    // Read on demand so transcript updates do not subscribe or render the composer.
    const history = promptHistory(store.getSnapshot()?.entries ?? []);
    const position = navigating ? history.indexOf(text) : -1;
    if (history.length === 0 || (navigating && position === -1)) {
      recalled.current = undefined;

      return false;
    }
    const next = event.key === "ArrowUp" ? history[position + 1] : (history[position - 1] ?? "");
    event.preventDefault();
    if (next !== undefined) {
      recalled.current = next || undefined;
      setText(next);
      // Restore after React commits, without moving the caret after a later edit.
      requestAnimationFrame(() => {
        const textarea = textareaRef.current;
        if (textarea?.value === next) {
          textarea.setSelectionRange(next.length, next.length);
        }
      });
    }

    return true;
  };

  return onHistoryKeyDown;
}
