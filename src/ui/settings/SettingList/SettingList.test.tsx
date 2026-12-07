// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import type { SettingsPageEntry, SettingValue } from "../../../protocol/settings-page";
import { SettingList } from "./SettingList";

/** A list setting as the host sends it, with the highest of its edits the host has answered. */
function entry(value: readonly string[], answeredEdit?: number): SettingsPageEntry {
  return {
    name: "additionalArgs",
    page: "General",
    pageLabel: "General",
    group: "launch",
    groupLabel: "CLI launch",
    title: "Launch arguments",
    description: "Extra CLI flags.",
    type: "array",
    applies: "restart",
    value,
    isModified: true,
    isWorkspaceValue: false,
    disabled: false,
    answeredEdit,
  };
}

/** Renders the list with a label and collects the lists it sends. */
function setup(items: readonly string[]) {
  const sent: SettingValue[] = [];
  const draw = (current: SettingsPageEntry) => (
    <>
      <span id="label">Arguments</span>
      <SettingList entry={current} labelId="label" onChange={(value) => sent.push(value)} />
    </>
  );
  const view = render(draw(entry(items)));
  const field = view.getByLabelText("Arguments") as HTMLInputElement;

  return {
    view,
    field,
    sent,
    update: (next: readonly string[], answeredEdit?: number) =>
      view.rerender(draw(entry(next, answeredEdit))),
  };
}

test("edits sent before the host answers build on each other", () => {
  const { view, field, sent } = setup(["--one"]);
  fireEvent.change(field, { target: { value: "--two" } });
  fireEvent.keyDown(field, { key: "Enter" });
  fireEvent.click(view.getByRole("button", { name: "Remove --one" }));
  expect(field.value).toBe("");
  expect(sent).toEqual([["--one", "--two"], ["--two"]]);
});

test("an early reply keeps the edits it has not answered yet", () => {
  const { field, sent, update } = setup([]);
  const add = (item: string) => {
    fireEvent.change(field, { target: { value: item } });
    fireEvent.keyDown(field, { key: "Enter" });
  };
  add("--first");
  add("--second");

  // The reply to the first edit, and a later update about another setting, leave the local list alone.
  update(["--first"], 1);
  update(["--first"], 1);
  add("--third");
  expect(sent.at(-1)).toEqual(["--first", "--second", "--third"]);
});

test("once every edit is answered, the list shows what the host stored", () => {
  const { view, field, update } = setup(["--one"]);
  fireEvent.change(field, { target: { value: "--refused" } });
  fireEvent.keyDown(field, { key: "Enter" });

  // A refused edit is answered with the list as it was.
  update(["--one"], 1);
  expect(view.queryByRole("button", { name: "Remove --refused" })).toBeNull();
});

test("the list follows the host after replies React drew as one", () => {
  const { view, field, update } = setup([]);
  for (const item of ["--a", "--b"]) {
    fireEvent.change(field, { target: { value: item } });
    fireEvent.keyDown(field, { key: "Enter" });
  }

  // Only the second reply is drawn; a later change made outside the page still shows.
  update(["--a", "--b"], 2);
  update(["--external"], 2);
  expect(view.queryByRole("button", { name: "Remove --a" })).toBeNull();
  expect(view.getByRole("button", { name: "Remove --external" })).toBeTruthy();
});

test("Escape drops the typed item instead of adding it", () => {
  const { field, sent } = setup(["--one"]);
  field.focus();
  fireEvent.change(field, { target: { value: "--discard" } });
  fireEvent.keyDown(field, { key: "Escape" });
  fireEvent.blur(field);
  expect(field.value).toBe("");
  expect(sent).toEqual([]);
});

test("the chips follow the list the host stores", () => {
  const { view, update } = setup(["--one"]);
  update(["--other"]);
  expect(view.queryByRole("button", { name: "Remove --one" })).toBeNull();
  expect(view.getByRole("button", { name: "Remove --other" })).toBeTruthy();
});
