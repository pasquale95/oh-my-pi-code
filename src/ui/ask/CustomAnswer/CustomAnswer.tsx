// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useRef, type ReactNode } from "react";
import type { AskItem } from "../helpers/ask-items";
import type { AskDraft } from "../hooks/use-ask-form";

interface CustomAnswerProps {
  // Id and radio-group prefix unique to the form.
  readonly idPrefix: string;
  // The question whose options are being answered.
  readonly question: AskItem;
  // The user's answer draft for that question.
  readonly draft: AskDraft;
  // Applies a partial update to the draft.
  readonly onDraftChange: (patch: Partial<AskDraft>) => void;
}

/**
 * Renders the free-text alternative answer for one question. Choosing it moves
 * focus into the text field, and ArrowUp at the start of the field returns to
 * the previous option, so the arrow keys never get trapped in the text.
 *
 * @param props the active question, draft and draft update action
 * @returns the custom-answer control
 */
export function CustomAnswer({
  idPrefix,
  question,
  draft,
  onDraftChange,
}: CustomAnswerProps): ReactNode {
  const otherId = `${idPrefix}-${question.id}-other`;
  const choice = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const focusOnOpen = useRef(false);

  // Move into the field when the user picks Other, not when a tab switch re-renders it.
  useEffect(() => {
    if (draft.other && focusOnOpen.current) {
      field.current?.focus();
    }
    focusOnOpen.current = false;
  }, [draft.other]);

  return (
    <div className="omp-ask-option omp-ask-option-other" data-selected={draft.other}>
      <input
        ref={choice}
        id={otherId}
        type={question.multi ? "checkbox" : "radio"}
        name={`${idPrefix}-${question.id}`}
        checked={draft.other}
        onChange={() => {
          focusOnOpen.current = !draft.other;
          onDraftChange({
            other: !draft.other,
            ...(question.multi ? {} : { selectedOptions: [] }),
          });
        }}
      />
      <div className="omp-ask-option-body">
        <label htmlFor={otherId}>{l10n.t("Other")}</label>
        {draft.other ? (
          <textarea
            ref={field}
            className="omp-ask-other-input"
            aria-label={l10n.t("Other answer")}
            placeholder={l10n.t("Type your own answer…")}
            rows={1}
            value={draft.customInput}
            onChange={(event) => onDraftChange({ customInput: event.currentTarget.value })}
            onKeyDown={(event) => {
              // At the very start of the text, ArrowUp leaves for the option above instead of moving the caret.
              const { selectionStart, selectionEnd } = event.currentTarget;
              if (
                event.key !== "ArrowUp" ||
                event.nativeEvent.isComposing ||
                selectionStart !== 0 ||
                selectionEnd !== 0
              ) {
                return;
              }
              const inputs = Array.from(
                choice.current
                  ?.closest("fieldset")
                  ?.querySelectorAll<HTMLInputElement>(
                    "input[type=radio]:not(:disabled), input[type=checkbox]:not(:disabled)",
                  ) ?? [],
              );
              const previous = inputs[inputs.indexOf(choice.current!) - 1];
              if (previous) {
                event.preventDefault();
                previous.focus();
                // A single-choice group selects what it focuses, as native arrow keys do.
                if (!question.multi) {
                  previous.click();
                }
              }
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
