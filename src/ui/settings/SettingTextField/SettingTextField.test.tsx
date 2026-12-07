// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import type { SettingsPageEntry, SettingValue } from "../../../protocol/settings-page";
import { SettingTextField } from "./SettingTextField";

/** A text setting and a count setting, as the host sends them. */
function entry(overrides: Partial<SettingsPageEntry> = {}): SettingsPageEntry {
  return {
    name: "cliPath",
    page: "General",
    pageLabel: "General",
    group: "launch",
    groupLabel: "CLI launch",
    title: "CLI path",
    description: "Path to the omp CLI.",
    type: "string",
    applies: "restart",
    value: "",
    isModified: false,
    isWorkspaceValue: false,
    disabled: false,
    ...overrides,
  };
}

const COUNT = { name: "mentionsMaxResults", type: "number", value: 500 } as const;

/** Renders the field with a label and collects the values it sends. */
function setup(initial = entry()) {
  const sent: SettingValue[] = [];
  const draw = (current: SettingsPageEntry) => (
    <>
      <span id="label">Field</span>
      <SettingTextField entry={current} labelId="label" onChange={(value) => sent.push(value)} />
    </>
  );
  const view = render(draw(initial));
  const field = view.getByLabelText("Field") as HTMLInputElement;

  return { field, sent, update: (next: SettingsPageEntry) => view.rerender(draw(next)) };
}

test("a typed value is sent once, when Enter is pressed or the field is left", () => {
  const { field, sent, update } = setup();

  // Typing alone sends nothing; the trimmed text is sent on Enter.
  field.focus();
  fireEvent.change(field, { target: { value: " ~/bin/omp " } });
  expect(sent).toEqual([]);
  fireEvent.keyDown(field, { key: "Enter" });
  expect(sent).toEqual(["~/bin/omp"]);

  // Once the host stores it, leaving the unchanged field sends nothing.
  update(entry({ value: "~/bin/omp", answeredEdit: 1 }));
  field.focus();
  fireEvent.blur(field);
  expect(sent).toHaveLength(1);
});

test("Escape drops the draft instead of sending it", () => {
  const { field, sent } = setup();
  field.focus();
  fireEvent.change(field, { target: { value: "/discard" } });
  fireEvent.keyDown(field, { key: "Escape" });
  fireEvent.blur(field);
  expect(field.value).toBe("");
  expect(sent).toEqual([]);
});

test("a refused save shows the stored value again", () => {
  const { field, sent, update } = setup();
  field.focus();
  fireEvent.change(field, { target: { value: "/unsaved/omp" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(sent).toEqual(["/unsaved/omp"]);

  // The host answers with the same stored value it had before.
  update(entry({ answeredEdit: 1 }));
  expect(field.value).toBe("");
});

test("a late reply keeps text typed after the save", () => {
  const { field, update } = setup();
  field.focus();
  fireEvent.change(field, { target: { value: "/first/save" } });
  fireEvent.keyDown(field, { key: "Enter" });
  field.focus();
  fireEvent.change(field, { target: { value: "/newer/unsent-draft" } });
  update(entry({ value: "/first/save", answeredEdit: 1 }));
  expect(field.value).toBe("/newer/unsent-draft");
});

test("an update about another setting keeps the typed draft", () => {
  const { field, update } = setup();
  field.focus();
  fireEvent.change(field, { target: { value: "/typing/omp" } });
  update(entry());
  expect(field.value).toBe("/typing/omp");
});

test("the field follows a value changed outside the page", () => {
  const { field, update } = setup();
  update(entry({ value: "/opt/omp" }));
  expect(field.value).toBe("/opt/omp");
});

test("a count that is not a positive whole number returns to the stored value", () => {
  const { field, sent } = setup(entry(COUNT));
  fireEvent.change(field, { target: { value: "0" } });
  fireEvent.blur(field);
  expect(field.value).toBe("500");
  expect(sent).toEqual([]);

  // A valid count is sent as a number.
  fireEvent.change(field, { target: { value: "50" } });
  fireEvent.blur(field);
  expect(sent).toEqual([50]);
});
