#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// Fails when a webview CSS selector matches no class, id or tag in the source.

import { dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { PurgeCSS } from "purgecss";

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

// Selectors for markup that our source does not spell out literally.
const safelist = {
  standard: [
    // HoverCard builds its side class from the `align` prop.
    /^omp-hover-card-(left|right)$/,
    // Tags produced by the markdown renderer.
    /^h[1-6]$/,
    "ol",
    "blockquote",
    // Markup produced by CodeMirror.
    /^cm-/,
    // Theme classes VS Code puts on the webview body.
    /^vscode-(light|dark|high-contrast(-light)?)$/,
  ],
  greedy: [
    // Markup produced by omp's tool-views.js renderer.
    /^tv-/,
    /^data-omp-output-metadata$/,
  ],
};

// Collect every selector that no source file can match.
const results = await new PurgeCSS().purge({
  css: [`${root}/src/ui/**/*.css`],
  content: [`${root}/src/**/*.{ts,tsx}`],
  safelist,
  rejected: true,
});
const unused = results.flatMap((result) =>
  (result.rejected ?? []).map(
    (selector) => `${relative(root, result.file ?? "")}: ${selector.replace(/\s+/g, " ")}`,
  ),
);

// Report and fail, or confirm the check passed.
if (unused.length > 0) {
  console.error(`check-css: ${unused.length} unused selectors:\n${unused.join("\n")}`);
  process.exit(1);
}
console.log(`check-css: ${results.length} files checked, no unused selectors.`);
