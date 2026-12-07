// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import {
  useEffect,
  useLayoutEffect,
  type ClipboardEventHandler,
  type KeyboardEventHandler,
  type ReactNode,
  type RefObject,
} from "react";
import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import { usePaneEvents } from "../../components/hooks/use-pane-events";
import type { HostStore } from "../../state/store";
import { commandHint, composerHighlights } from "../helpers/composer-highlights";
import type { ComposerTrigger } from "../helpers/detect-trigger";
import { useValidatedMentions } from "../hooks/use-validated-mentions";

const NO_COMMANDS: readonly RpcAvailableSlashCommand[] = [];

/**
 * The composer's text box. Everything you type lands here; confirmed file
 * mentions, the command omp will run, issue references and the open search
 * trigger get a highlighted chip look behind the caret, a draft that is only
 * a command is followed by the dimmed shape of its arguments, and pasted
 * images attach to the prompt instead of pasting into the text.
 *
 * @param props the input value, placeholder, handlers, focus ref, host store, commands and open trigger
 * @returns the input and highlight overlay
 */
export function MentionTextarea({
  text,
  readOnly = false,
  placeholder = l10n.t("Ask anything. @ for files, / for commands, $ for models"),
  textareaRef,
  store,
  commands = NO_COMMANDS,
  trigger,
  onChange,
  onKeyDown,
  onPaste,
}: {
  text: string;
  readOnly?: boolean;
  placeholder?: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  store: HostStore;
  commands?: readonly RpcAvailableSlashCommand[];
  trigger?: ComposerTrigger;
  onChange: (text: string, cursor: number) => void;
  onKeyDown: KeyboardEventHandler<HTMLTextAreaElement>;
  onPaste: ClipboardEventHandler<HTMLTextAreaElement>;
}): ReactNode {
  // Only host-confirmed references receive a file highlight.
  const confirmedPaths = useValidatedMentions(text, store);
  // A draft that is only a command shows the shape of its arguments.
  const hint = commandHint(text, commands);
  // Keep the overlay aligned when the draft changes before a scroll event.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
    const highlight = el.previousElementSibling as HTMLElement | null;
    if (highlight) {
      highlight.scrollTop = el.scrollTop;
    }
  }, [text, textareaRef]);

  // Pane scope tells whether this pane holds its tab's focus; without panes it always does.
  const paneEvents = usePaneEvents();

  // Focus the input when the host requests it.
  useEffect(() => store.onFocusComposer(() => textareaRef.current?.focus()), [store, textareaRef]);

  // Focus the input when it appears and each time its tab is shown, unless another pane of the tab holds focus.
  useEffect(() => {
    if (paneEvents.focused()) {
      textareaRef.current?.focus();
    }
  }, [paneEvents, textareaRef]);

  // A text box hidden or removed while focused gets no blur event, so report the lost focus
  // before React detaches it; one that no longer holds focus has already reported through
  // its own blur or its successor's focus.
  useLayoutEffect(() => {
    const textarea = textareaRef.current;

    return () => {
      if (textarea && document.activeElement === textarea) {
        store.sendIntent({ kind: "setChatInputFocus", focused: false });
      }
    };
  }, [store, textareaRef]);

  return (
    <div className="omp-input-wrap">
      <div className="omp-input-highlight" aria-hidden>
        {composerHighlights(text, confirmedPaths, commands, trigger).map((segment, index) =>
          segment.isHighlighted ? (
            <mark className="omp-mention" key={index}>
              {segment.text}
            </mark>
          ) : (
            segment.text
          ),
        )}
        {hint ? <span className="omp-input-ghost">{hint}</span> : null}
        {text ? "\n" : null}
      </div>
      <textarea
        ref={textareaRef}
        className="omp-composer-input"
        value={text}
        readOnly={readOnly}
        aria-label={l10n.t("Message")}
        placeholder={placeholder}
        onFocus={() => store.sendIntent({ kind: "setChatInputFocus", focused: true })}
        onBlur={() => store.sendIntent({ kind: "setChatInputFocus", focused: false })}
        onChange={(event) => {
          if (!readOnly) {
            onChange(event.target.value, event.target.selectionStart ?? event.target.value.length);
          }
        }}
        onKeyDown={onKeyDown}
        onPaste={(event) => {
          if (readOnly) {
            event.preventDefault();

            return;
          }
          onPaste(event);
        }}
        onScroll={(event) => {
          const highlight = event.currentTarget.previousElementSibling as HTMLElement | null;
          if (highlight) {
            highlight.scrollTop = event.currentTarget.scrollTop;
          }
        }}
      />
    </div>
  );
}
