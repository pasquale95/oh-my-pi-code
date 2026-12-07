// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { SETTINGS } from "../session/settings-registry";

/**
 * The language the extension's own views and messages use, with the
 * translations for it. VS Code's display language is the default; the
 * language setting can replace it for everything the extension draws itself.
 */
export interface DisplayLanguage {
  /** Locale id, used for the webviews' lang attribute and their date formats. */
  readonly language: string;
  /** Translations of the code catalog; absent means English. */
  readonly bundle: Record<string, string> | undefined;
  /**
   * Setting descriptions keyed by configuration key, when they differ from the
   * manifest VS Code localized; absent means use that manifest.
   */
  readonly settingDescriptions: Readonly<Record<string, string>> | undefined;
}

/** The setting value that follows VS Code's display language. */
export const FOLLOW_VSCODE = "auto";

/**
 * Picks the language from the setting and loads its catalogs from the extension's files.
 *
 * @param choice the language setting; a value outside the registry's choices follows VS Code
 * @param vscodeLanguage VS Code's display language
 * @param vscodeBundle the code catalog VS Code loaded for its display language
 * @param readCatalog reads a JSON catalog by path relative to the extension root; undefined when missing or invalid
 * @param settingKeys configuration keys of every setting, for their descriptions
 * @returns the language to use and its translations
 */
export function resolveDisplayLanguage(
  choice: string,
  vscodeLanguage: string,
  vscodeBundle: Record<string, string> | undefined,
  readCatalog: (path: string) => Record<string, string> | undefined,
  settingKeys: readonly string[],
): DisplayLanguage {
  // Only a choice the registry lists is honoured: a hand-edited "en_US" would otherwise reach
  // the webviews' date formatting, which throws on an invalid locale id. VS Code's own language
  // is trusted: VS Code always reports a valid locale id.
  const chosen = SETTINGS.language.enum?.includes(choice) ? choice : FOLLOW_VSCODE;

  // Following VS Code, or choosing its own language, needs nothing beyond what it loaded.
  if (chosen === FOLLOW_VSCODE || chosen === vscodeLanguage) {
    return { language: vscodeLanguage, bundle: vscodeBundle, settingDescriptions: undefined };
  }

  // English is the source text, so it has no code catalog; others fall back to it per key.
  const english = chosen === "en";
  const bundle = english ? undefined : readCatalog(`l10n/bundle.l10n.${chosen}.json`);
  const manifest = {
    ...readCatalog("package.nls.json"),
    ...(english ? {} : readCatalog(`package.nls.${chosen}.json`)),
  };

  // Descriptions are looked up by the key the manifest generator writes for each setting.
  const settingDescriptions = Object.fromEntries(
    settingKeys.flatMap((key) => {
      const text = manifest[`setting.${key}.description`];

      return text === undefined ? [] : [[key, text] as const];
    }),
  );

  return { language: chosen, bundle, settingDescriptions };
}
