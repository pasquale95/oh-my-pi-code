// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { mentionFilePath } from "../composer/helpers/highlight-mentions";
import type { Reference } from "../composer/helpers/references";
import { fileIconUrl } from "./file-icon";

/**
 * Builds the inline look of a reference, an icon followed by its short name,
 * for the message box and for sent messages. The text as written is its tooltip.
 *
 * @param reference what the message refers to
 * @param isInteractive whether it opens its file or page; in the message box it is only text
 * @returns the element, built from text and attributes only, never from markup
 */
export function referenceElement(reference: Reference, isInteractive: boolean): HTMLElement {
  const { kind, source, label, icon, path, href } = reference;
  const element = document.createElement(isInteractive && href ? "a" : "span");
  element.className = "omp-mention";
  element.dataset.kind = kind;
  element.title = source;

  // A page opens through its link; a file through the click handler that reads `data-mention`.
  if (isInteractive && href) {
    element.setAttribute("href", href);
  }
  if (isInteractive && path !== undefined) {
    element.dataset.mention = path;
    element.setAttribute("role", "link");
    element.tabIndex = 0;
  }

  // Files show the icon of their type when the icon theme is available.
  const iconsBaseUri = window.__OMP_SETTINGS__?.fileIconsBaseUri;
  let image: HTMLElement;
  if (path !== undefined && iconsBaseUri) {
    image = document.createElement("img");
    image.className = "omp-file-icon";
    image.setAttribute("src", fileIconUrl(iconsBaseUri, mentionFilePath(path)));
    image.setAttribute("alt", "");
  } else {
    image = document.createElement("span");
    image.className = `codicon codicon-${icon}`;
  }
  image.setAttribute("aria-hidden", "true");
  element.append(image, label);

  return element;
}
