// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "bun:test";
import { useId, useState } from "react";
import { choiceField } from "../../../../test/fixtures/host-state";
import { CustomAnswer } from "../CustomAnswer/CustomAnswer";
import { askItems, type AskItem } from "../helpers/ask-items";
import type { AskDraft } from "../hooks/use-ask-form";
import { QuestionOption } from "./QuestionOption";

const [question] = askItems({
  requestId: "storage",
  fields: [choiceField("Which storage?", ["SQLite", "Postgres"])],
}) as [AskItem];

function SingleChoiceFixture() {
  const idPrefix = useId();
  const [draft, setDraft] = useState<AskDraft>({
    selectedOptions: [],
    other: true,
    customInput: "Files",
  });
  const updateDraft = (patch: Partial<AskDraft>) =>
    setDraft((previous) => ({ ...previous, ...patch }));

  return (
    <>
      <QuestionOption
        idPrefix={idPrefix}
        question={question}
        option={question.options[0]!}
        draft={draft}
        onDraftChange={updateDraft}
      />
      <QuestionOption
        idPrefix={idPrefix}
        question={question}
        option={question.options[1]!}
        draft={draft}
        onDraftChange={updateDraft}
      />
      <CustomAnswer
        idPrefix={idPrefix}
        question={question}
        draft={draft}
        onDraftChange={updateDraft}
      />
    </>
  );
}

test("selecting a radio option clears the active custom answer", () => {
  // Arrange a single-choice question whose custom answer is active.
  render(<SingleChoiceFixture />);
  expect(screen.getByRole("textbox", { name: "Other answer" })).toBeTruthy();

  // Act by selecting one of the listed options.
  fireEvent.click(screen.getByRole("radio", { name: "Postgres" }));

  // Assert that the selected option replaces and hides the custom answer.
  expect((screen.getByRole("radio", { name: "Postgres" }) as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByRole("textbox", { name: "Other answer" })).toBeNull();
});

test("two forms asking the same question never share a radio group or an id", () => {
  // Arrange two conversations showing a question with the same id.
  const view = render(
    <>
      <SingleChoiceFixture />
      <SingleChoiceFixture />
    </>,
  );

  // Assert that each form's radios form their own group and every id is unique.
  const radios = Array.from(view.container.querySelectorAll<HTMLInputElement>("input[type=radio]"));
  expect(radios.map((radio) => radio.name)).toHaveLength(6);
  expect(new Set(radios.map((radio) => radio.name)).size).toBe(2);
  const ids = Array.from(view.container.querySelectorAll("[id]"), (element) => element.id);
  expect(new Set(ids).size).toBe(ids.length);
});
