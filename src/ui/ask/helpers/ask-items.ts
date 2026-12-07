// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { PendingForm, PendingFormField } from "../../../protocol/host-state";
import type { FormFieldAnswer } from "../../../protocol/webview-messages";
import type { AskDraft } from "../hooks/use-ask-form";

type FormSpans = Extract<PendingFormField["field"], { kind: "choice" }>["label"];
type TextField = Extract<PendingFormField["field"], { kind: "text" }>;

interface AskItemOption {
  // Text on the option row.
  readonly label: string;
  // Identifier picks are tracked by: the option's index, since labels may repeat.
  readonly key: string;
  // Whether the option cannot be picked.
  readonly disabled?: boolean;
  // Whether the option carries the Recommended badge.
  readonly recommended?: boolean;
  // Styled label runs of a form option, drawn instead of the plain label.
  readonly spans?: FormSpans;
}

/**
 * One question tab, built from one HTML form field.
 */
export interface AskItem {
  // Stable identifier, unique within the card.
  readonly id: string;
  // Question text presented to the user.
  readonly question: string;
  // Options available for selection; empty for a text field.
  readonly options: readonly AskItemOption[];
  // Whether the user may select more than one option.
  readonly multi?: boolean;
  // Whether a free-text Other answer is offered.
  readonly other?: boolean;
  // Whether an answer is needed.
  readonly required?: boolean;
  // Content shown above the question.
  readonly context?: PendingFormField["context"];
  // Content shown below the question and above its answers.
  readonly details?: PendingFormField["details"];
  // Set when the answer is typed text rather than a pick.
  readonly text?: TextField;
  // Why the host rejected the last answer.
  readonly error?: string;
}

/**
 * Turns one form field into a question tab.
 *
 * @param entry the host's field with its question, context and error
 * @param index position of the field in the form
 * @returns the equivalent question item
 */
function formItem(entry: PendingFormField, index: number): AskItem {
  const { field } = entry;
  const common = {
    id: String(index),
    question: entry.question,
    context: entry.context,
    details: entry.details,
    required: field.required,
    ...(entry.error ? { error: entry.error } : {}),
  };
  if (field.kind === "text") {
    return { ...common, options: [], text: field };
  }

  return {
    ...common,
    multi: field.multi,
    other: field.other,
    options: field.options.map((option, optionIndex) => ({
      label: option.label.map((span) => span.text).join(""),
      key: String(optionIndex),
      spans: option.label,
      disabled: option.disabled,
      recommended: option.checked,
    })),
  };
}

/**
 * Lists the question tabs of a pending form.
 *
 * @param ask the HTML form
 * @returns one item per field, in order
 */
export function askItems(ask: PendingForm): readonly AskItem[] {
  return ask.fields.map(formItem);
}

/**
 * Builds the draft a tab opens with: the field's defaults. A single choice
 * keeps only its first default.
 *
 * @param item the question tab
 * @returns the starting draft
 */
export function initialDraft(item: AskItem): AskDraft {
  if (item.text) {
    return { selectedOptions: [], other: false, customInput: item.text.value };
  }
  // Options carry their default in the recommended flag; a disabled one is never submitted.
  const defaults = item.options.filter((option) => option.recommended && !option.disabled);

  return {
    selectedOptions: (item.multi ? defaults : defaults.slice(0, 1)).map((option) => option.key),
    other: false,
    customInput: "",
  };
}

/**
 * Whether a draft satisfies its question's requirements.
 *
 * @param item the question tab
 * @param draft the user's draft for it
 * @returns true when the tab needs nothing more from the user
 */
export function isAnswered(item: AskItem, draft: AskDraft): boolean {
  if (item.text) {
    return item.required === false || draft.customInput.trim().length > 0;
  }
  if (draft.other && draft.customInput.trim().length === 0) {
    return false;
  }

  return item.required === false || draft.selectedOptions.length > 0 || draft.other;
}

/**
 * Turns every draft of a form into the answers the host expects.
 *
 * @param items the form's question tabs
 * @param drafts the user's drafts, one per tab
 * @returns one answer per field, in order
 */
export function formFieldAnswers(
  items: readonly AskItem[],
  drafts: readonly AskDraft[],
): FormFieldAnswer[] {
  return items.map((item, index): FormFieldAnswer => {
    const draft = drafts[index]!;
    if (item.text) {
      return { kind: "text", text: draft.customInput };
    }

    return {
      kind: "choice",
      checked: item.options.flatMap((option, optionIndex) =>
        draft.selectedOptions.includes(option.key) ? [optionIndex] : [],
      ),
      // The Other text is the only free text and is trimmed before sending.
      ...(draft.other ? { other: draft.customInput.trim() } : {}),
    };
  });
}
