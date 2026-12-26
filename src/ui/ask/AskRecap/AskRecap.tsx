// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";
import { StepDetails } from "../../transcript/StepDetails/StepDetails";
import { parseAskRecap } from "../helpers/parse-ask-recap";

/**
 * Renders a completed `ask` call from its persisted arguments and answers:
 * each field's question with the answer omp recorded.
 *
 * @param args the original tool arguments, carrying the form
 * @param result the persisted tool result
 * @param isError whether the tool failed
 * @returns the expandable question and answer recap
 */
export function AskRecap({
  args,
  result,
  isError,
}: {
  args: unknown;
  result?: unknown;
  isError?: boolean;
}): ReactNode {
  const { answers, content, isError: resultIsError, timedOut } = parseAskRecap(args, result);

  // A failed call or one without recorded answers is not answered; a deadline answer is not the user's.
  const failed = isError || resultIsError || answers.length === 0;
  // Only a user's own answer counts as answered, so the flag never reads a translated label.
  const answered = !failed && !timedOut;
  const status = failed
    ? l10n.t("Not answered")
    : timedOut
      ? l10n.t("Timed out")
      : l10n.t("Answered");

  return (
    <StepDetails
      className="omp-ask-recap"
      summaryClassName="omp-ask-recap-summary"
      answered={answered}
      summary={
        <>
          <span className="omp-ask-recap-heading">
            <span>{l10n.t("Questions")}</span>
          </span>
          <span className="omp-ask-recap-meta">
            <span>{status}</span>
            {answers.length > 0 ? (
              <span>
                {" · "}
                {answers.length === 1
                  ? l10n.t("1 question")
                  : l10n.t("{0} questions", answers.length)}
              </span>
            ) : null}
            <Icon name="chevron-down" />
          </span>
        </>
      }
    >
      <div className="omp-ask-recap-panel">
        {answers.map((entry, index) => (
          <section className="omp-ask-recap-question" key={index}>
            <h4>{entry.question}</h4>
            <div className="omp-ask-option-description">
              {entry.answer || l10n.t("(no answer)")}
            </div>
            {entry.notes.map((note, noteIndex) => (
              <div className="omp-ask-option-description" key={noteIndex}>
                ✎ {note.unchosen ? l10n.t("{0} (not chosen)", note.text) : note.text}
              </div>
            ))}
          </section>
        ))}
        {timedOut && !failed ? (
          <span className="omp-ask-hint">
            {l10n.t("Auto-selected after timeout — not a user choice")}
          </span>
        ) : null}
        {failed ? (
          <div className="omp-ask-hint">{content || l10n.t("No answers recorded.")}</div>
        ) : null}
      </div>
    </StepDetails>
  );
}
