// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import type { AskItem } from "../helpers/ask-items";

interface QuestionTabsProps {
  // Id prefix unique to this form, shared with its tab panel.
  readonly idPrefix: string;
  // Every question in the batch, in asked order; a rejected one is marked.
  readonly questions: readonly Pick<AskItem, "id" | "error">[];
  // Index of the question currently shown.
  readonly active: number;
  // Whether the question at each index has a valid answer.
  readonly isAnswered: (index: number) => boolean;
  // Switches the shown question to the one at an index.
  readonly onActivate: (index: number) => void;
}

/**
 * The numbered tabs across the top of the agent's questionnaire —
 * one per question, marked when answered. Arrow keys move between
 * tabs so a keyboard-only answer never needs the mouse.
 *
 * @param props the question labels and active-tab state
 * @returns the question tab list
 */
export function QuestionTabs({
  idPrefix,
  questions,
  active,
  isAnswered,
  onActivate,
}: QuestionTabsProps): ReactNode {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const moveFocus = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (
      event.key !== "ArrowRight" &&
      event.key !== "ArrowLeft" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }

    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? questions.length - 1
          : (active + (event.key === "ArrowRight" ? 1 : -1) + questions.length) % questions.length;
    onActivate(next);
    tabs.current[next]?.focus();
  };

  return (
    <div className="omp-ask-tabs" role="tablist" aria-label={l10n.t("Questions")}>
      {questions.map((item, index) => {
        const answered = isAnswered(index);

        return (
          <button
            key={item.id}
            ref={(element) => {
              tabs.current[index] = element;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${index}`}
            aria-controls={`${idPrefix}-panel`}
            aria-selected={index === active}
            data-answered={answered}
            data-error={item.error !== undefined}
            aria-description={
              item.error !== undefined
                ? l10n.t("Needs attention")
                : answered
                  ? l10n.t("Answered")
                  : l10n.t("Not answered")
            }
            tabIndex={index === active ? 0 : -1}
            onClick={() => onActivate(index)}
            onKeyDown={moveFocus}
          >
            {l10n.t("Question {0}", index + 1)}
          </button>
        );
      })}
    </div>
  );
}
