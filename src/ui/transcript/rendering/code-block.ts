// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { copyText } from "../helpers/message-meta";

/**
 * Builds the icon button that copies text to the clipboard.
 *
 * @param label the accessible name and tooltip
 * @param className the class naming the button's placement
 * @param getText reads the text to copy when the button is clicked
 * @returns the unattached button
 */
export function createCopyButton(
  label: string,
  className: string,
  getText: () => string,
): HTMLButtonElement {
  // Icon-only button named for assistive technology.
  const button = document.createElement("button");
  button.type = "button";
  button.className = `omp-icon-button ${className}`;
  button.setAttribute("aria-label", label);
  button.title = label;
  const glyph = document.createElement("span");
  glyph.className = "codicon codicon-copy";
  glyph.setAttribute("aria-hidden", "true");
  button.append(glyph);

  // A click only writes; like Copy message, it shows no confirmation.
  button.addEventListener("click", () => {
    copyText(getText());
  });

  return button;
}

/** Wraps a fenced code block and adds a hover control that copies its source. */
class CodeBlock extends HTMLElement {
  /** Adds the copy control once, however often the element is reconnected. */
  connectedCallback(): void {
    if (this.querySelector(":scope > .omp-code-copy")) {
      return;
    }
    this.append(
      createCopyButton(l10n.t("Copy code"), "omp-code-copy", () => {
        // Every block, fenced or raw, ends with one added newline that is not part of the source.
        const text = this.querySelector("pre")?.textContent ?? "";

        return text.endsWith("\n") ? text.slice(0, -1) : text;
      }),
    );
  }
}

// Custom elements work for every Markdown caller, including imperative skill output.
if (!customElements.get("omp-code")) {
  customElements.define("omp-code", CodeBlock);
}
