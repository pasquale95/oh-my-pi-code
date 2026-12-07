// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { SETTINGS } from "../session/settings-registry";
import { FOLLOW_VSCODE, resolveDisplayLanguage } from "./display-language";

// The reader the resolver gets in production: only the files it is handed exist.
const catalogs: Record<string, Record<string, string>> = {
  "l10n/bundle.l10n.it.json": { Send: "Invia" },
  "package.nls.json": { "setting.omp.language.description": "English description" },
  "package.nls.it.json": {
    "setting.omp.language.description": "Descrizione italiana",
    "setting.omp.notifications.enabled.description": "Notifiche",
  },
};

// The reader the resolver gets in production: only the files it is handed exist.
const readCatalog = (path: string): Record<string, string> | undefined => catalogs[path];

describe("resolveDisplayLanguage", () => {
  test("follows VS Code and keeps the bundle it loaded", () => {
    const resolved = resolveDisplayLanguage(FOLLOW_VSCODE, "it", { Send: "Invia" }, readCatalog, [
      "omp.language",
    ]);

    expect(resolved).toEqual({
      language: "it",
      bundle: { Send: "Invia" },
      settingDescriptions: undefined,
    });
  });

  test("choosing VS Code's own language changes nothing", () => {
    const resolved = resolveDisplayLanguage("it", "it", { Send: "Invia" }, readCatalog, [
      "omp.language",
    ]);

    expect(resolved.bundle).toEqual({ Send: "Invia" });
    expect(resolved.settingDescriptions).toBeUndefined();
  });

  test("overrides VS Code with the chosen language's catalogs", () => {
    const resolved = resolveDisplayLanguage("it", "en", undefined, readCatalog, [
      "omp.language",
      "omp.notifications.enabled",
    ]);

    expect(resolved.language).toBe("it");
    expect(resolved.bundle).toEqual({ Send: "Invia" });
    expect(resolved.settingDescriptions).toEqual({
      "omp.language": "Descrizione italiana",
      "omp.notifications.enabled": "Notifiche",
    });
  });

  test("English overrides load no bundle and fall back to the English manifest", () => {
    const resolved = resolveDisplayLanguage("en", "it", { Send: "Invia" }, readCatalog, [
      "omp.language",
    ]);

    expect(resolved.bundle).toBeUndefined();
    expect(resolved.settingDescriptions).toEqual({ "omp.language": "English description" });
  });

  test("a catalog missing for the chosen language falls back to English per key", () => {
    const resolved = resolveDisplayLanguage("fr", "en", undefined, readCatalog, ["omp.language"]);

    expect(resolved.language).toBe("fr");
    expect(resolved.bundle).toBeUndefined();
    expect(resolved.settingDescriptions).toEqual({ "omp.language": "English description" });
  });

  test("a value the registry does not list follows VS Code's language", () => {
    const resolved = resolveDisplayLanguage("en_US", "it", { Send: "Invia" }, readCatalog, [
      "omp.language",
    ]);

    expect(resolved).toEqual({
      language: "it",
      bundle: { Send: "Invia" },
      settingDescriptions: undefined,
    });
  });

  test("every language the setting offers resolves to a locale id Intl accepts", () => {
    // The sentinel is not a locale; it resolves to VS Code's language, which VS Code makes valid.
    const choices = SETTINGS.language.enum!.filter((choice) => choice !== FOLLOW_VSCODE);

    for (const choice of choices) {
      const resolved = resolveDisplayLanguage(choice, "en", undefined, readCatalog, []);

      expect(() => Intl.getCanonicalLocales(resolved.language)).not.toThrow();
    }
  });
});
