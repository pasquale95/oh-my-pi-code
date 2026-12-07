// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { afterEach, expect, test } from "bun:test";
import { SETTING_GROUPS, SETTINGS, type SettingKey } from "../session/settings-registry";
import {
  groupLabel,
  optionLabel,
  pageLabel,
  settingPlaceholder,
  settingTitle,
} from "./setting-labels";

const NAMES = Object.keys(SETTINGS) as SettingKey[];
const PLACEHOLDERS = NAMES.flatMap((name) => {
  const placeholder = SETTINGS[name].placeholder;

  return placeholder === undefined ? [] : [[name, placeholder] as const];
});

/** A bundle that turns each English text into a marker naming it, so a translation is unmistakable. */
function markerBundle(texts: readonly string[]): Record<string, string> {
  return Object.fromEntries(texts.map((text) => [text, `«${text}»`]));
}

/** Gives the catalog a bundle translating every text the registry holds. */
function translateEverything(): void {
  const texts = [
    ...NAMES.map((name) => SETTINGS[name].title),
    ...PLACEHOLDERS.map(([, placeholder]) => placeholder),
    ...Object.values(SETTING_GROUPS).flatMap((group) => [group.title, group.page]),
  ];
  l10n.config({ contents: markerBundle(texts) });
}

// Tests share one catalog, so the bundle never leaks into the next test.
afterEach(() => l10n.config({ contents: {} }));

test("translates the title of every registry setting", () => {
  translateEverything();
  for (const name of NAMES) {
    expect(settingTitle(name)).toBe(`«${SETTINGS[name].title}»`);
  }
});

test("translates the placeholder of every registry setting that has one", () => {
  translateEverything();
  for (const [name, placeholder] of PLACEHOLDERS) {
    expect(settingPlaceholder(name)).toBe(`«${placeholder}»`);
  }
  expect(PLACEHOLDERS.length).toBeGreaterThan(0);
});

test("translates the heading of every registry group", () => {
  translateEverything();
  for (const [id, group] of Object.entries(SETTING_GROUPS)) {
    expect(groupLabel(id)).toBe(`«${group.title}»`);
  }
});

test("translates the name of every page the registry uses", () => {
  translateEverything();
  for (const page of new Set(Object.values(SETTING_GROUPS).map((group) => group.page))) {
    expect(pageLabel(page)).toBe(`«${page}»`);
  }
});

test("gives every allowed value of a choice setting its own label", () => {
  // A value without a case would show its raw stored form to every language.
  for (const name of NAMES) {
    for (const value of SETTINGS[name].enum ?? []) {
      expect(optionLabel(value)).not.toBe(value);
    }
  }
});

test("keeps the English text when the catalog has no bundle for it", () => {
  expect(settingTitle("cliPath")).toBe("CLI path");
  expect(settingPlaceholder("additionalArgs")).toBe("Add an argument");
  expect(groupLabel("launch")).toBe("CLI launch");
  expect(pageLabel("General")).toBe("General");
});

test("passes an id it does not know through untouched", () => {
  translateEverything();
  expect(settingTitle("notASetting")).toBe("notASetting");
  expect(settingPlaceholder("notASetting")).toBeUndefined();
  expect(groupLabel("notAGroup")).toBe("notAGroup");
  expect(pageLabel("NotAPage")).toBe("NotAPage");
});
