// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { PendingForm } from "../../../protocol/host-state";
import { Icon } from "../../components/Icon/Icon";
import { useRequestFocus } from "../../requests/hooks/use-request-focus";
import type { HostStore } from "../../state/store";
import { AskFooter } from "../AskFooter/AskFooter";
import { FormContext } from "../FormContext/FormContext";
import { useAskForm } from "../hooks/use-ask-form";
import { QuestionPanel } from "../QuestionPanel/QuestionPanel";
import { QuestionTabs } from "../QuestionTabs/QuestionTabs";

interface AskFormProps {
  // The unanswered HTML form this card presents.
  readonly ask: PendingForm;
  // Sends explicit answers and cancellations to the host.
  readonly store: HostStore;
}

/**
 * The questionnaire the agent shows when it needs structured answers:
 * one question at a time, tabbed like a form wizard, with checkboxes
 * or radio buttons per question and your answers collected until you
 * submit them all together. The first option takes focus when the form
 * appears, unless you are typing elsewhere. Enter only sets an answer: on a
 * single-choice option or in a one-line text field it moves to the next question
 * in order, and it never sends. A mouse click on a single-choice option moves to
 * the next unanswered question. Left and Right move between questions, Ctrl or
 * Cmd with Enter sends the form like the Submit button, and Escape cancels it.
 *
 * @param props the pending form and its host store
 * @returns the interactive question form
 */
export function AskForm({ ask, store }: AskFormProps): ReactNode {
  const {
    items,
    drafts,
    active,
    collapsed,
    submitted,
    remaining,
    isAnswered,
    activate,
    setCollapsed,
    updateActiveDraft,
    cancel,
    submit,
  } = useAskForm(ask, store);
  const idPrefix = useId();
  const question = items[active]!;
  const draft = drafts[active]!;

  // Focus the first option so the form works from the keyboard, and hand focus back when it closes.
  const card = useRef<HTMLElement>(null);
  useRequestFocus(card, "form input:not(:disabled), form textarea:not(:disabled)");

  // Keyboard moves between questions put focus on the new question's chosen or first option.
  const focusPanel = useRef(false);
  useEffect(() => {
    if (!focusPanel.current) {
      return;
    }
    focusPanel.current = false;
    const form = card.current?.querySelector("form");
    (
      form?.querySelector<HTMLElement>("input:checked:not(:disabled)") ??
      form?.querySelector<HTMLElement>("input:not(:disabled), textarea:not(:disabled)")
    )?.focus();
  }, [active]);

  const questionCount = items.length;
  const goTo = (index: number) => {
    focusPanel.current = true;
    activate(index);
  };
  // The next question in order; the last question stays where it is.
  const goToNext = () => {
    if (active + 1 < questionCount) {
      goTo(active + 1);
    }
  };
  // The next question after this one, wrapping around, that still lacks an answer.
  const nextUnanswered = (): number | undefined => {
    for (let step = 1; step < questionCount; step++) {
      const index = (active + step) % questionCount;
      if (!isAnswered(index)) {
        return index;
      }
    }

    return undefined;
  };

  // Ctrl or Cmd with Enter sends the form from any control in the card, tabs included, as the Submit
  // button does. It lives on the card because the tabs sit outside the form.
  const onCardKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      card.current?.querySelector("form")?.requestSubmit();
    }
  };

  // Keys that answer and move through the form from any option. The card owns Ctrl or Cmd with Enter.
  const onFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (
      event.nativeEvent.isComposing ||
      (event.key === "Enter" && (event.metaKey || event.ctrlKey))
    ) {
      return;
    }
    const target = event.target;

    // A textarea keeps Enter for new lines, and a focused button keeps its own Enter.
    if (!(target instanceof HTMLInputElement)) {
      return;
    }

    // Enter in a one-line field keeps the text and moves to the next question; it never sends.
    if (event.key === "Enter" && target.type !== "radio" && target.type !== "checkbox") {
      event.preventDefault();
      goToNext();
      return;
    }

    // Enter picks a single-choice option, since a browser does not select a radio on Enter,
    // then moves to the next question. Other only opens its text field.
    if (event.key === "Enter" && target.type === "radio" && !event.defaultPrevented) {
      event.preventDefault();
      if (!target.checked) {
        target.click();
      }
      if (!target.closest(".omp-ask-option-other")) {
        goToNext();
      }
      return;
    }

    // Left and Right move between questions from an option, as they do on the tab strip.
    if (
      questionCount > 1 &&
      (target.type === "radio" || target.type === "checkbox") &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
      !event.altKey
    ) {
      event.preventDefault();
      goTo((active + (event.key === "ArrowRight" ? 1 : -1) + questionCount) % questionCount);
    }
  };

  // A mouse click on a single-choice option moves a batch on to the next unanswered question.
  const onFormClick = (event: MouseEvent<HTMLFormElement>) => {
    // Keyboard and scripted clicks report no click count, so arrow keys never jump questions.
    const target = event.target;
    if (
      event.detail === 0 ||
      questionCount === 1 ||
      submitted ||
      !(target instanceof Element) ||
      target.closest(".omp-ask-option-other")
    ) {
      return;
    }
    const option = target.closest(".omp-ask-option");
    if (!option?.querySelector("input[type=radio]")) {
      return;
    }

    // Wait for a label click to reach its radio, so the pick lands on this question before moving.
    setTimeout(() => {
      const next = nextUnanswered();
      if (next !== undefined) {
        goTo(next);
      }
    });
  };

  return (
    <section
      ref={card}
      className="omp-ask-card"
      role="dialog"
      aria-label={l10n.t("Questions")}
      data-omp-request-id={ask.requestId}
      onKeyDown={onCardKeyDown}
    >
      <header className="omp-ask-toolbar">
        <QuestionTabs
          idPrefix={idPrefix}
          questions={items}
          active={active}
          isAnswered={isAnswered}
          onActivate={activate}
        />
        <button
          type="button"
          className="omp-icon-button omp-ask-collapse"
          aria-label={collapsed ? l10n.t("Expand questions") : l10n.t("Collapse questions")}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          <Icon name={collapsed ? "chevron-right" : "chevron-down"} />
        </button>
        <button
          type="button"
          className="omp-icon-button omp-ask-close"
          aria-label={l10n.t("Cancel questions")}
          disabled={submitted}
          onClick={cancel}
        >
          <Icon name="close" />
        </button>
      </header>
      <div hidden={collapsed}>
        <form noValidate onSubmit={submit} onKeyDown={onFormKeyDown} onClick={onFormClick}>
          {ask.intro?.length ? (
            <div className="omp-ask-intro">
              <FormContext blocks={ask.intro} />
            </div>
          ) : null}
          <QuestionPanel
            idPrefix={idPrefix}
            active={active}
            question={question}
            draft={draft}
            submitted={submitted}
            onDraftChange={updateActiveDraft}
          />
          <AskFooter submitted={submitted} remaining={remaining} />
        </form>
      </div>
    </section>
  );
}
