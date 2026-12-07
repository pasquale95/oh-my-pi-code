// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import type { SettingsPageEntry } from "../../../protocol/settings-page";
import { SettingControl } from "./SettingControl";

/** Builds one choice setting, so each test changes only what it checks. */
function choiceEntry(options: string[], value: string, labels?: Record<string, string>) {
  return {
    name: "language",
    page: "General",
    pageLabel: "General",
    group: "language",
    groupLabel: "Language",
    title: "Display language",
    description: "Language of the views.",
    type: "string",
    options,
    optionLabels: labels,
    applies: "immediate",
    value,
    isModified: false,
    isWorkspaceValue: false,
    disabled: false,
  } satisfies SettingsPageEntry;
}

describe("SettingControl choices", () => {
  test("choices are a dropdown of the labelled options", () => {
    render(
      <SettingControl
        entry={choiceEntry(["auto", "en", "it"], "it", {
          auto: "Follow VS Code",
          en: "English",
          it: "Italiano",
        })}
        labelId="l"
        onChange={() => 0}
      />,
    );

    // happy-dom does not resolve aria-labelledby to an accessible name, so the
    // label link is checked directly instead of through the role query.
    const dropdown = screen.getByRole("combobox") as HTMLSelectElement;
    expect(dropdown.getAttribute("aria-labelledby")).toBe("l");
    expect(dropdown.value).toBe("it");
    expect(Array.from(dropdown.options).map((option) => option.textContent)).toEqual([
      "Follow VS Code",
      "English",
      "Italiano",
    ]);
    expect(dropdown.value).toBe("it");
  });

  test("picking a dropdown option sends its value, not its label", async () => {
    let sent: string | undefined;
    render(
      <SettingControl
        entry={choiceEntry(["auto", "en", "it", "fr"], "auto", { fr: "Français" })}
        labelId="l"
        onChange={(value) => {
          sent = String(value);

          return 0;
        }}
      />,
    );

    const dropdown = screen.getByRole("combobox") as HTMLSelectElement;
    dropdown.value = "fr";
    dropdown.dispatchEvent(new Event("change", { bubbles: true }));

    expect(sent).toBe("fr");
  });
});
