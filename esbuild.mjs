// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { build, context } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const watch = process.argv.includes("--watch");

const extensionOptions = {
  entryPoints: [path.join(root, "src/extension.ts")],
  outfile: path.join(root, "dist/extension.js"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode"],
  // omp leaves `Bun.stripANSI` for Node hosts to replace; Node's own ANSI stripper does the same job.
  define: { "Bun.stripANSI": "stripVTControlCharacters" },
  inject: [path.join(root, "scripts/js/node-shims.mjs")],
  sourcemap: true,
  logLevel: "info",
};

const webviewOptions = {
  entryPoints: [path.join(root, "src/ui/main.tsx")],
  outfile: path.join(root, "dist/webview/main.js"),
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
  // The webview ships to users; Mermaid's chunk graph alone is 13MB unminified.
  minify: true,
  sourcemap: true,
  logLevel: "info",
};

// The settings page is its own small bundle, so it never loads the chat's renderers.
const settingsPageOptions = {
  ...webviewOptions,
  entryPoints: [path.join(root, "src/ui/settings.tsx")],
  outfile: path.join(root, "dist/webview/settings.js"),
};

// The webview stylesheet: one entry that @imports the per-component sheets
// in cascade order, bundled into a single file.
const stylesOptions = {
  entryPoints: [path.join(root, "src/ui/styles.css")],
  outfile: path.join(root, "dist/webview/styles.css"),
  bundle: true,
  logLevel: "info",
};

/** Copies the static assets required by the webview into its output directory. */
async function copyStaticAssets() {
  const outDir = path.join(root, "dist/webview");
  mkdirSync(outDir, { recursive: true });
  // omp publishes the tool-card renderer as one browser script that injects its own styles.
  cpSync(
    path.join(root, "node_modules/@oh-my-pi/pi-coding-agent/dist/tool-views.js"),
    path.join(outDir, "tool-views.js"),
  );
  // codicon.css references ./codicon.ttf relatively, so both must land in
  // the same directory — the webview loads VSCode's own icon set rather
  // than shipping a second icon vocabulary.
  const codiconsDir = path.join(root, "node_modules/@vscode/codicons/dist");
  cpSync(path.join(codiconsDir, "codicon.css"), path.join(outDir, "codicon.css"));
  cpSync(path.join(codiconsDir, "codicon.ttf"), path.join(outDir, "codicon.ttf"));

  // material-icon-theme assets for the @-palette: the lookup manifest is
  // served as a static JSON (bundling it would bloat main.js by ~450KB —
  // esbuild does not tree-shake JSON) and only the referenced SVGs are
  // copied, renamed so `.clone.svg` variants answer to their plain name.
  const iconsPkg = path.join(root, "node_modules/material-icon-theme");
  const iconsManifest = JSON.parse(
    readFileSync(path.join(iconsPkg, "dist/material-icons.json"), "utf8"),
  );
  // Upstream's readme icon is an info glyph; use the markdown mark instead.
  for (const [k, v] of Object.entries(iconsManifest.fileNames ?? {})) {
    if (v === "readme") {
      iconsManifest.fileNames[k] = "markdown";
    }
  }
  writeFileSync(path.join(outDir, "file-icons-manifest.json"), JSON.stringify(iconsManifest));
  const fileIconsDir = path.join(outDir, "file-icons");
  mkdirSync(fileIconsDir, { recursive: true });
  const iconNames = new Set(
    [
      iconsManifest.file,
      ...Object.values(iconsManifest.fileNames ?? {}),
      ...Object.values(iconsManifest.fileExtensions ?? {}),
    ].filter((n) => typeof n === "string"),
  );
  for (const name of iconNames) {
    const plain = path.join(iconsPkg, "icons", `${name}.svg`);
    const clone = path.join(iconsPkg, "icons", `${name}.clone.svg`);
    const source = existsSync(plain) ? plain : existsSync(clone) ? clone : undefined;
    if (source) {
      cpSync(source, path.join(fileIconsDir, `${name}.svg`));
    }
  }
}

/** Builds the extension and webview, or watches their inputs for changes. */
async function run() {
  await copyStaticAssets();
  const allOptions = [extensionOptions, webviewOptions, settingsPageOptions, stylesOptions];
  if (watch) {
    const contexts = await Promise.all(allOptions.map((options) => context(options)));
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log("watching for changes...");
  } else {
    await Promise.all(allOptions.map((options) => build(options)));
    assertNoBunGlobals();
  }
}

/**
 * Fails the build when the extension bundle reads the `Bun` global, which
 * does not exist in VS Code's Node extension host.
 */
function assertNoBunGlobals() {
  const bundle = readFileSync(extensionOptions.outfile, "utf8");
  const uses = [...new Set(bundle.match(/\bBun\.[A-Za-z_$][\w$]*/g))];
  if (uses.length > 0) {
    throw new Error(
      `dist/extension.js uses Bun globals that Node lacks: ${uses.join(", ")}. Replace them at bundle time in esbuild.mjs.`,
    );
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
