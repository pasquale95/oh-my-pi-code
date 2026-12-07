// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { JSDOM } from "jsdom";

// One window for the whole run, never closed: test files share Bun's module cache, so DOMPurify,
// the highlighter and custom elements bind to the first window they see and must never find it
// closed or replaced by a second one.
const dom = new JSDOM("");
const globals = {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  customElements: dom.window.customElements,
  MutationObserver: dom.window.MutationObserver,
};

/** Registers the shared jsdom globals; modules that bind to the DOM must be imported after it. */
export function installJsdom(): void {
  Object.assign(globalThis, globals);
}

/** Removes the globals so later tier-1 files never see a DOM, while the window stays open. */
export function removeJsdom(): void {
  for (const name of Object.keys(globals)) {
    Reflect.deleteProperty(globalThis, name);
  }
}
