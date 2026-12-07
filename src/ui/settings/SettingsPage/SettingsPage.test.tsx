// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import type { SettingsPageEntry, SettingsPageIntent } from "../../../protocol/settings-page";
import { SettingsPage } from "./SettingsPage";

/** One setting of each kind, spread over two pages. */
function entries(overrides: Record<string, Partial<SettingsPageEntry>> = {}): SettingsPageEntry[] {
  const base: SettingsPageEntry[] = [
    {
      name: "cliPath",
      page: "General",
      pageLabel: "General",
      group: "launch",
      groupLabel: "CLI launch",
      title: "CLI path",
      description: "Path to the `omp` CLI.",
      type: "string",
      placeholder: "Auto-detect",
      applies: "restart",
      value: "",
      isModified: false,
      isWorkspaceValue: false,
      disabled: false,
    },
    {
      name: "additionalArgs",
      page: "General",
      pageLabel: "General",
      group: "launch",
      groupLabel: "CLI launch",
      title: "Launch arguments",
      description: "Extra CLI flags.",
      type: "array",
      placeholder: "Add an argument",
      applies: "restart",
      value: ["--one", "--two"],
      isModified: true,
      isWorkspaceValue: false,
      disabled: false,
    },
    {
      name: "autoStart",
      page: "General",
      pageLabel: "General",
      group: "launch",
      groupLabel: "CLI launch",
      title: "Start automatically",
      description: "Spawn omp automatically.",
      type: "boolean",
      applies: "window",
      value: true,
      isModified: false,
      isWorkspaceValue: false,
      disabled: false,
    },
    {
      name: "transcriptDensity",
      page: "Chat",
      pageLabel: "Chat",
      group: "transcript",
      groupLabel: "Transcript",
      title: "Density",
      description: "Vertical spacing.",
      type: "string",
      options: ["comfortable", "compact"],
      applies: "immediate",
      value: "comfortable",
      isModified: false,
      isWorkspaceValue: false,
      disabled: false,
    },
    {
      name: "mentionsMaxResults",
      page: "Chat",
      pageLabel: "Chat",
      group: "mentions",
      groupLabel: "Mentions",
      title: "Result limit",
      description: "Maximum number of files.",
      type: "number",
      applies: "immediate",
      value: 500,
      isModified: false,
      isWorkspaceValue: false,
      disabled: false,
    },
  ];

  return base.map((entry) => ({ ...entry, ...overrides[entry.name] }));
}

/** Renders the page and collects what it sends to the host. */
function setup(list = entries(), version = "1.2.3") {
  const intents: SettingsPageIntent[] = [];
  const view = render(
    <SettingsPage version={version} entries={list} sendIntent={(intent) => intents.push(intent)} />,
  );

  return { view, intents };
}

test("omits the version label when no version is given", () => {
  // Arrange & Act: render the page with an empty version string.
  const { view } = setup(entries(), "");

  // Assert: no version label or stray prefix appears beside the logo.
  expect(view.container.querySelector(".omp-settings-version")).toBeNull();
});

test("shows the groups of the first page and switches page from the rail", () => {
  const { view } = setup();
  expect(view.getByText("v1.2.3")).toBeTruthy();
  expect(view.getByRole("heading", { level: 1 }).textContent).toBe("General");
  expect(view.getByRole("heading", { level: 2 }).textContent).toBe("CLI launch");
  expect(view.queryByText("Density")).toBeNull();

  // The other page replaces the content and becomes the current rail item.
  fireEvent.click(view.getByRole("button", { name: "Chat" }));
  expect(view.getByRole("heading", { level: 1 }).textContent).toBe("Chat");
  expect(view.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
    "Transcript",
    "Mentions",
  ]);
  expect(view.getByRole("button", { name: "Chat" }).getAttribute("aria-current")).toBe("page");
});

test("a switch and a choice change their setting at once", () => {
  const { view, intents } = setup();
  fireEvent.click(view.getByRole("switch", { name: "Start automatically" }));
  fireEvent.click(view.getByRole("button", { name: "Chat" }));
  // A choice is a dropdown, so the density change picks its option.
  const density = view.getByRole("combobox") as HTMLSelectElement;
  density.value = "compact";
  fireEvent.change(density);
  expect(intents).toEqual([
    { kind: "setSetting", name: "autoStart", value: false, editId: expect.any(Number) },
    { kind: "setSetting", name: "transcriptDensity", value: "compact", editId: expect.any(Number) },
  ]);

  // Edits are numbered across the page, one after another.
  const ids = intents.map((intent) => (intent.kind === "setSetting" ? intent.editId : 0));
  expect(ids[1]).toBe(ids[0]! + 1);
});

test("only a stored setting offers to remove it, and a workspace value is labelled", () => {
  const { view, intents } = setup(
    entries({ autoStart: { value: false, isModified: true, isWorkspaceValue: true } }),
  );
  expect(view.queryByRole("button", { name: "Remove the CLI path override" })).toBeNull();
  expect(view.getByText("Workspace")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Remove the Start automatically override" }));
  expect(intents).toEqual([{ kind: "resetSetting", name: "autoStart" }]);
});

test("a greyed-out setting can be neither changed nor reset", () => {
  const { view } = setup(entries({ autoStart: { isModified: true, disabled: true } }));
  expect(view.getByRole("switch", { name: "Start automatically" }).hasAttribute("disabled")).toBe(
    true,
  );
  expect(
    view.queryByRole("button", { name: "Remove the Start automatically override" }),
  ).toBeNull();
});

test("the agent's settings open through the host", () => {
  const { view, intents } = setup();
  fireEvent.click(view.getByRole("button", { name: /Agent settings/ }));
  expect(intents).toEqual([{ kind: "openOmpSettings" }]);
});

test("two groups whose labels translate alike stay two sections", () => {
  // A language where both headings end up the same still keeps one section per registry group.
  const { view } = setup(
    entries({
      cliPath: { group: "launch", groupLabel: "Launch" },
      additionalArgs: { group: "launch", groupLabel: "Launch" },
      autoStart: { group: "launch", groupLabel: "Launch" },
      transcriptDensity: { page: "General", group: "notifications", groupLabel: "Launch" },
    }),
  );
  expect(view.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
    "Launch",
    "Launch",
  ]);
  expect(view.getAllByRole("switch").length).toBe(1);
});

test("a page whose label differs from its id keeps its icon and stays selectable", () => {
  const { view } = setup(entries({ transcriptDensity: { pageLabel: "Conversazione" } }));
  fireEvent.click(view.getByRole("button", { name: "Conversazione" }));
  expect(view.getByRole("heading", { level: 1 }).textContent).toBe("Conversazione");
  expect(view.getByRole("button", { name: "Conversazione" }).getAttribute("aria-current")).toBe(
    "page",
  );

  // The icon follows the page id, not the label it now shows.
  expect(
    view
      .getByRole("button", { name: "Conversazione" })
      .querySelector(".codicon")
      ?.getAttribute("class"),
  ).toContain("codicon-comment-discussion");
});
