// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { CustomAnswer } from "../CustomAnswer/CustomAnswer";
import { FormContext } from "../FormContext/FormContext";
import type { AskItem } from "../helpers/ask-items";
import type { AskDraft } from "../hooks/use-ask-form";
import { QuestionOption } from "../QuestionOption/QuestionOption";

// Input types a form text field may render natively; anything else is plain text.
const INPUT_TYPES = [
  "text",
  "email",
  "url",
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
  "tel",
  "search",
  "password",
];

// Number and range fields are text boxes, because a number box refuses most text, a slider always
// shows a value even when the field has none, and the CLI accepts any text for them.
const NUMERIC_TYPES = ["number", "range"];

interface QuestionPanelProps {
  // Id and radio-group prefix unique to this form, shared with its tabs.
  readonly idPrefix: string;
  // The question being answered in this tab panel.
  readonly question: AskItem;
  // Index of the active question across the batch.
  readonly active: number;
  // The user's answer draft for that question.
  readonly draft: AskDraft;
  // Whether the answers are already on their way to the host.
  readonly submitted: boolean;
  // Applies a partial update to the draft.
  readonly onDraftChange: (patch: Partial<AskDraft>) => void;
}

/**
 * Renders the active question and its editable answer controls. A
 * multiple-choice question gets arrow-key movement between its checkboxes,
 * which browsers only provide for radio buttons, and Enter to tick or untick
 * one. Enter on a radio is handled by the form, which also owns sending. A
 * form field shows its context first, may ask for typed text instead of a
 * pick, and shows why the host rejected its last answer. The form's rules,
 * such as a required answer, are not enforced: the CLI accepts answers that break them.
 *
 * @param props the active question, draft and draft update action
 * @returns the active question tab panel
 */
export function QuestionPanel({
  idPrefix,
  question,
  active,
  draft,
  submitted,
  onDraftChange,
}: QuestionPanelProps): ReactNode {
  const text = question.text;
  const errorId = question.error ? `${idPrefix}-${question.id}-error` : undefined;
  const typed = {
    "aria-label": question.question,
    "aria-invalid": errorId ? true : undefined,
    "aria-describedby": errorId,
    className: "omp-ask-other-input omp-ask-text-answer",
    placeholder: text?.placeholder,
    required: text?.required,
    minLength: text?.minLength,
    value: draft.customInput,
    onChange: (event: { currentTarget: { value: string } }) =>
      onDraftChange({ customInput: event.currentTarget.value }),
  };
  // A single choice can go back to no answer, which a selected radio alone cannot do. Required ones too,
  // because the CLI treats required as a hint.
  const clearable = !question.multi && (draft.selectedOptions.length > 0 || draft.other);

  return (
    <div
      role="tabpanel"
      id={`${idPrefix}-panel`}
      aria-labelledby={`${idPrefix}-tab-${active}`}
      className="omp-ask-question"
    >
      {question.context?.length ? <FormContext blocks={question.context} /> : null}
      <fieldset disabled={submitted} aria-describedby={text ? undefined : errorId}>
        <legend className="omp-ask-question-text">{question.question}</legend>
        {question.details?.length ? <FormContext blocks={question.details} /> : null}
        {text ? (
          text.multiline ? (
            <textarea {...typed} rows={text.rows} />
          ) : (
            <input
              {...typed}
              type={INPUT_TYPES.includes(text.type) ? text.type : "text"}
              inputMode={NUMERIC_TYPES.includes(text.type) ? "decimal" : undefined}
              min={text.min}
              max={text.max}
              pattern={text.pattern}
            />
          )
        ) : (
          <>
            <div className="omp-ask-hint-row">
              <p className="omp-ask-hint">
                {question.multi ? l10n.t("Select all that apply.") : l10n.t("Select one answer.")}
              </p>
              {clearable ? (
                <button
                  type="button"
                  className="omp-secondary-button omp-ask-clear"
                  onClick={(event) => {
                    // Focus the first radio before this button disappears, so focus stays in the group.
                    event.currentTarget
                      .closest("fieldset")
                      ?.querySelector<HTMLInputElement>("input[type=radio]:not(:disabled)")
                      ?.focus();
                    onDraftChange({ selectedOptions: [], other: false, customInput: "" });
                  }}
                >
                  {l10n.t("Clear answer")}
                </button>
              ) : null}
            </div>
            <div
              className="omp-ask-options"
              onKeyDown={(event) => {
                // Only checkboxes of a multiple-choice question need help; radios already move with the arrow keys.
                if (!question.multi || !(event.target instanceof HTMLInputElement)) {
                  return;
                }
                if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
                  // Enter ticks the focused checkbox instead of submitting the form.
                  event.preventDefault();
                  event.target.click();
                  return;
                }
                // Arrows move focus between checkboxes without toggling them, wrapping at both ends.
                const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
                if (step === 0) {
                  return;
                }
                const boxes = Array.from(
                  event.currentTarget.querySelectorAll<HTMLInputElement>(
                    "input[type=checkbox]:not(:disabled)",
                  ),
                );
                event.preventDefault();
                boxes[(boxes.indexOf(event.target) + step + boxes.length) % boxes.length]?.focus();
              }}
            >
              {question.options.map((option) => (
                <QuestionOption
                  key={option.key}
                  idPrefix={idPrefix}
                  question={question}
                  option={option}
                  draft={draft}
                  onDraftChange={onDraftChange}
                />
              ))}
              {question.other === false ? null : (
                <CustomAnswer
                  idPrefix={idPrefix}
                  question={question}
                  draft={draft}
                  onDraftChange={onDraftChange}
                />
              )}
            </div>
          </>
        )}
        {question.error ? (
          <p id={errorId} className="omp-ask-error" role="alert">
            {question.error}
          </p>
        ) : null}
      </fieldset>
    </div>
  );
}
