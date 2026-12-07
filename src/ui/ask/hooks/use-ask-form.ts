// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from "react";
import type { PendingForm } from "../../../protocol/host-state";
import { usePaneEvents } from "../../components/hooks/use-pane-events";
import type { HostStore } from "../../state/store";
import {
  askItems,
  formFieldAnswers,
  initialDraft,
  isAnswered,
  type AskItem,
} from "../helpers/ask-items";

export interface AskDraft {
  // Picked options, by index for a form field.
  readonly selectedOptions: string[];
  // Whether the free-text "Other" answer is selected.
  readonly other: boolean;
  // The free-text answer typed into the "Other" field.
  readonly customInput: string;
}

interface UseAskFormResult {
  // One question tab per question or form field, in asked order.
  readonly items: readonly AskItem[];
  // One answer draft per question, in asked order.
  readonly drafts: readonly AskDraft[];
  // Index of the question currently shown.
  readonly active: number;
  // Whether the questionnaire is collapsed to its tab strip.
  readonly collapsed: boolean;
  // Whether the answers are already on their way to the host.
  readonly submitted: boolean;
  // Milliseconds left before a timeout auto-selects, when one is running.
  readonly remaining: number | undefined;
  // Whether the question at an index has a valid answer.
  readonly isAnswered: (index: number) => boolean;
  // Switches the shown question to the one at an index.
  readonly activate: (index: number) => void;
  // Collapses or expands the questionnaire body.
  readonly setCollapsed: Dispatch<SetStateAction<boolean>>;
  // Applies a partial update to the active question's draft.
  readonly updateActiveDraft: (patch: Partial<AskDraft>) => void;
  // Cancels the whole interview with an explicit host reply.
  readonly cancel: () => void;
  // Submits every draft as the request's answer.
  readonly submit: (event: FormEvent<HTMLFormElement>) => void;
}

/**
 * Owns a question card's draft, lifecycle, cancellation and submission for
 * an HTML form. A form the host sends back with errors keeps every draft,
 * reopens for another attempt and moves to the first field that needs
 * attention.
 *
 * @param ask the unanswered HTML form
 * @param store sends explicit answers and cancellations to the host
 * @returns state and actions for one mounted question form
 */
export function useAskForm(ask: PendingForm, store: HostStore): UseAskFormResult {
  // Every question starts at its defaults; the form is mounted per request ID, so
  // a replacement request remounts the form rather than reusing these drafts.
  const items = useMemo(() => askItems(ask), [ask]);
  const [drafts, setDrafts] = useState<AskDraft[]>(() => items.map(initialDraft));
  const [active, setActive] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // A ref, not state: it must gate double submissions without triggering a render.
  const sent = useRef(false);
  const [remaining, setRemaining] = useState<number>();
  const { deadlineMs } = ask;

  // Refresh before paint on first display and on return, without restarting the CLI's timeout.
  useLayoutEffect(() => {
    if (deadlineMs === undefined) {
      return;
    }

    setRemaining(Math.max(0, deadlineMs - performance.now()));
    const timer = setInterval(() => setRemaining(Math.max(0, deadlineMs - performance.now())), 250);

    return () => clearInterval(timer);
  }, [deadlineMs]);

  // Cancels once; the host and OMP remain responsible for request lifetime.
  const cancel = useCallback(() => {
    if (!sent.current) {
      sent.current = true;
      setSubmitted(true);
      store.sendIntent({ kind: "answerForm", requestId: ask.requestId, cancelled: true });
    }
  }, [ask, store]);

  // A rejected form answer reopens the form on the first field with an error.
  useEffect(() => {
    const first = items.findIndex((item) => item.error);
    if (first >= 0) {
      sent.current = false;
      setSubmitted(false);
      setActive(first);
    }
  }, [items]);

  // Escape cancels, unless a modal viewer already claimed the key, an IME is composing, or the
  // key belongs to another pane.
  const pane = usePaneEvents();
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !event.isComposing &&
        pane.reacts(event.target)
      ) {
        event.preventDefault();
        cancel();
      }
    };

    window.addEventListener("keydown", escape);

    return () => window.removeEventListener("keydown", escape);
  }, [cancel, pane]);

  // Updates one question without changing the active tab or sending an intent.
  const updateActiveDraft = useCallback(
    (patch: Partial<AskDraft>) =>
      setDrafts((previous) =>
        previous.map((answer, index) => (index === active ? { ...answer, ...patch } : answer)),
      ),
    [active],
  );
  const answered = useCallback(
    (index: number) => isAnswered(items[index]!, drafts[index]!),
    [drafts, items],
  );

  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      // Send once, even with required questions left empty: the CLI treats the form's rules as hints.
      // The sent ref keeps a double Ctrl+Enter or a racing cancel from answering twice.
      if (sent.current) {
        return;
      }

      sent.current = true;
      setSubmitted(true);
      store.sendIntent({
        kind: "answerForm",
        requestId: ask.requestId,
        answers: formFieldAnswers(items, drafts),
      });
    },
    [ask, drafts, items, store],
  );

  return {
    items,
    drafts,
    active,
    collapsed,
    submitted,
    remaining,
    isAnswered: answered,
    activate: setActive,
    setCollapsed,
    updateActiveDraft,
    cancel,
    submit,
  };
}
