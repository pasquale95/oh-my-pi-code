// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// Bundles omp's tool-card renderer (the <omp-tool-view> custom element) from the
// omp source installed as a GitHub dependency.

import { build } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/**
 * Bundles omp's tool-card renderer into one self-contained browser script.
 *
 * The entry is omp's standalone tool-render module, so the bundle holds only the
 * tool cards and their styles, never the export page around them. React, KaTeX
 * and the omp packages resolve from this repository's dependencies.
 *
 * @returns script text that injects its own styles and registers `<omp-tool-view>`
 * @throws when the omp source is missing, its version differs from the pinned npm
 *   packages, or esbuild emits no JavaScript
 */
export async function bundleToolViews() {
  // Fail early with a fix hint instead of an esbuild resolution error.
  const ompDir = join(root, "node_modules/omp");
  const entry = join(ompDir, "packages/collab-web/src/tool-render/standalone.tsx");
  if (!existsSync(entry)) {
    throw new Error(
      `omp source not found at ${entry}; run bun install and check the omp tag in package.json`,
    );
  }

  // The git tag and the npm pins must describe the same omp release.
  const sourceVersion = readVersion(join(ompDir, "packages/coding-agent/package.json"));
  const pinnedVersion = readVersion(
    join(root, "node_modules/@oh-my-pi/pi-coding-agent/package.json"),
  );
  if (sourceVersion !== pinnedVersion) {
    throw new Error(
      `omp source is ${sourceVersion} but @oh-my-pi/pi-coding-agent is ${pinnedVersion}; align the omp tag in package.json`,
    );
  }

  // Bundle in memory; an outdir makes esbuild emit the CSS as a separate output.
  const result = await build({
    entryPoints: [entry],
    outdir: join(root, "dist/webview"),
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    target: "es2022",
    minify: true,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });

  // Pick the script and its stylesheet out of the build outputs.
  const js = result.outputFiles.find((file) => file.path.endsWith(".js"))?.text;
  if (!js) {
    throw new Error("esbuild produced no JS output for the tool-card renderer");
  }
  const css = result.outputFiles.find((file) => file.path.endsWith(".css"))?.text ?? "";

  // The webview loads one script, so the stylesheet is injected from JS.
  const injectStyles = `(()=>{var s=document.createElement("style");s.dataset.ompToolViews="";s.textContent=${JSON.stringify(css)};(document.head||document.documentElement).appendChild(s);})();`;

  return injectStyles + js;
}

/**
 * Reads the version field of a package.json file.
 *
 * @param {string} file absolute path to the package.json
 * @returns {string} the package version
 */
function readVersion(file) {
  return JSON.parse(readFileSync(file, "utf8")).version;
}
