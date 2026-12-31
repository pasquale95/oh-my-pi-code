// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import * as l10n from "@vscode/l10n";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ClipboardEventHandler,
  type KeyboardEventHandler,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import { usePaneEvents } from "../../components/hooks/use-pane-events";
import { hasFileIcons } from "../../helpers/file-icon";
import type { HostStore } from "../../state/store";
import type { ComposerTrigger } from "../helpers/detect-trigger";
import {
  applySettings,
  endsReference,
  messageState,
  type MessageInputHandle,
} from "../helpers/message-editor";
import { useValidatedMentions } from "../hooks/use-validated-mentions";

const NO_COMMANDS: readonly RpcAvailableSlashCommand[] = [];

/**
 * The composer's text box. The draft is always plain text, exactly what omp
 * receives; confirmed files, issues, pull requests and the command omp will run
 * are only drawn as an icon and a short name, which the caret and Backspace
 * treat as one character. A draft that is only a command is followed by the
 * dimmed shape of its arguments, and pasted images attach to the prompt instead
 * of pasting into the text.
 *
 * @param props the draft, placeholder, handlers, handle ref, host store, commands and open trigger;
 *   `onChange` also tells whether the caret is right after a finished reference
 * @returns the text box
 */
export function MessageInput({
  text,
  readOnly = false,
  placeholder = l10n.t(
    "Ask anything. `@` for files, `#` for issues, `/` for commands, `$` for models",
  ),
  inputRef,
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
  inputRef: RefObject<MessageInputHandle | null>;
  store: HostStore;
  commands?: readonly RpcAvailableSlashCommand[];
  trigger?: ComposerTrigger;
  onChange: (text: string, cursor: number, isAfterReference: boolean) => void;
  onKeyDown: KeyboardEventHandler<HTMLElement>;
  onPaste: ClipboardEventHandler<HTMLElement>;
}): ReactNode {
  // Only host-confirmed files are drawn as references. The icon theme can load later and redraws them.
  const confirmedPaths = useValidatedMentions(text, store);
  const iconsLoaded = hasFileIcons();
  const settings = useMemo(
    () => ({ confirmedPaths, commands, trigger, placeholder, readOnly }),
    [confirmedPaths, commands, trigger, placeholder, readOnly, iconsLoaded],
  );

  // The editor outlives renders, so it reads the current values from here.
  const latest = useRef({ text, settings, onChange });
  latest.current = { text, settings, onChange };
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView>(null);
  const isComposerEdit = useRef(false);
  const extension = useMemo(
    () => [
      EditorView.contentAttributes.of({
        class: "omp-composer-input",
        "aria-label": l10n.t("Message"),
      }),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) {
          return;
        }
        const { doc, selection } = update.state;
        const cursor = selection.main.head;
        const report = () =>
          latest.current.onChange(doc.toString(), cursor, endsReference(update.state, cursor));

        // Typed text must reach the draft before the next key, or a quick Enter would send the
        // message without its last letters. The composer's own edits render with its other updates.
        if (isComposerEdit.current) {
          report();
        } else {
          flushSync(report);
        }
      }),
    ],
    [],
  );

  // A hidden tab removes the editor but not this component, so its caret and undo history are kept.
  const hiddenState = useRef<EditorState>(undefined);
  useLayoutEffect(() => {
    const view = new EditorView({
      parent: wrapRef.current!,
      state:
        hiddenState.current ??
        messageState(latest.current.text, latest.current.settings, extension),
    });
    hiddenState.current = undefined;
    viewRef.current = view;
    inputRef.current = {
      focus: () => view.focus(),
      read: () => {
        const { from, to } = view.state.selection.main;

        return { text: view.state.doc.toString(), from, to };
      },
      edit: ({ from, to, insert, caret }) => {
        if (view.state.readOnly) {
          return false;
        }
        isComposerEdit.current = true;
        try {
          view.dispatch({
            changes: { from, to, insert },
            selection: { anchor: caret },
            userEvent: "input.complete",
            scrollIntoView: true,
          });
        } finally {
          isComposerEdit.current = false;
        }

        return true;
      },
    };

    return () => {
      // A focused text box that goes away gets no blur event, so report the lost focus here. One
      // that no longer holds focus has already reported it.
      if (document.activeElement === view.contentDOM) {
        store.sendIntent({ kind: "setChatInputFocus", focused: false });
      }
      hiddenState.current = view.state;
      viewRef.current = null;
      inputRef.current = null;
      view.destroy();
    };
  }, [store, inputRef, extension]);

  // A draft replaced from outside, such as a sent or recalled one, starts fresh; typed text is already there.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view && !view.state.toText(text).eq(view.state.doc)) {
      view.setState(messageState(text, latest.current.settings, extension));
    }
  }, [text, extension]);
  useLayoutEffect(() => {
    if (viewRef.current) {
      applySettings(viewRef.current, settings);
    }
  }, [settings]);

  // Pane scope tells whether this pane holds its tab's focus; without panes it always does.
  const paneEvents = usePaneEvents();

  // Focus the input when the host requests it.
  useEffect(() => store.onFocusComposer(() => inputRef.current?.focus()), [store, inputRef]);

  // Focus the input when it appears and each time its tab is shown, unless another pane of the tab holds focus.
  useEffect(() => {
    if (paneEvents.focused()) {
      inputRef.current?.focus();
    }
  }, [paneEvents, inputRef]);

  // Capture handlers run before the editor's own, which skips every event they prevent.
  return (
    <div
      ref={wrapRef}
      className="omp-input-wrap"
      onFocus={() => store.sendIntent({ kind: "setChatInputFocus", focused: true })}
      onBlur={() => store.sendIntent({ kind: "setChatInputFocus", focused: false })}
      onKeyDownCapture={onKeyDown}
      onPasteCapture={(event) => {
        if (readOnly) {
          event.preventDefault();

          return;
        }
        onPaste(event);
      }}
    />
  );
}
