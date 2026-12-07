// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";

declare global {
  interface Window {
    /** Injected by the host before the bundle loads; absent bundle means English. */
    __OMP_L10N__?: { bundle?: Record<string, string> };
  }
}

/**
 * Loads the host's translations so later l10n.t calls return the display language.
 *
 * @returns nothing
 */
export function configureWebviewL10n(): void {
  const bundle = window.__OMP_L10N__?.bundle;

  // English needs no bundle: every call already carries its English text.
  if (bundle) {
    l10n.config({ contents: bundle });
  }
}

/**
 * The locale for dates and numbers: the language the host chose for this page.
 *
 * @returns the page's language, or undefined for the browser default
 */
export function displayLocale(): string | undefined {
  return document.documentElement.lang || undefined;
}
