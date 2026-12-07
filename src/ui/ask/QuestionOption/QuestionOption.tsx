// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { FormSpans } from "../FormContext/FormContext";
import type { AskItem } from "../helpers/ask-items";
import type { AskDraft } from "../hooks/use-ask-form";

interface QuestionOptionProps {
  // Prefix unique to the form, so radio groups never span two forms.
  readonly idPrefix: string;
  // The question this choice belongs to.
  readonly question: AskItem;
  // The answer choice being rendered.
  readonly option: AskItem["options"][number];
  // The user's answer draft for that question.
  readonly draft: AskDraft;
  // Applies a partial update to the draft.
  readonly onDraftChange: (patch: Partial<AskDraft>) => void;
}

/**
 * Renders one form answer choice for the active question.
 *
 * @param props the option, current draft and draft update action
 * @returns the option control and its descriptive content
 */
export function QuestionOption({
  idPrefix,
  question,
  option,
  draft,
  onDraftChange,
}: QuestionOptionProps): ReactNode {
  const key = option.key;
  const selected = draft.selectedOptions.includes(key);

  return (
    <label className="omp-ask-option" data-selected={selected}>
      <input
        type={question.multi ? "checkbox" : "radio"}
        name={`${idPrefix}-${question.id}`}
        checked={selected}
        disabled={option.disabled}
        onChange={() =>
          onDraftChange({
            selectedOptions: question.multi
              ? selected
                ? draft.selectedOptions.filter((picked) => picked !== key)
                : [...draft.selectedOptions, key]
              : [key],
            ...(question.multi ? {} : { other: false }),
          })
        }
      />
      <span className="omp-ask-option-body">
        <span className="omp-ask-option-label">
          {option.spans ? <FormSpans spans={option.spans} /> : option.label}
          {option.recommended ? (
            <span className="omp-ask-recommended-badge">{l10n.t("Recommended")}</span>
          ) : null}
        </span>
      </span>
    </label>
  );
}
