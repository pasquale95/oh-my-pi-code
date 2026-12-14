#!/usr/bin/env bun
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// Checks vsce's actual package inventory after building, without resolving dependencies.

import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/** Reports leaked development files and missing runtime assets.
 *
 * @param files the packaged file paths
 * @param main the extension entrypoint path
 * @returns package inventory violations
 */
export function packageViolations(files, main) {
  const allowed =
    /^(?:dist\/.+|resources\/.+|l10n\/bundle\.l10n(?:\.[\w-]+)?\.json|package(?:\.nls(?:\.[\w-]+)?)?\.json|README\.md|LICENSE|CHANGELOG\.md)$/;
  const violations = files
    .filter((file) => !allowed.test(file))
    .map((file) => `Unexpected packaged file: ${file}`);
  const required = [
    "package.json",
    "package.nls.json",
    "l10n/bundle.l10n.json",
    "README.md",
    "LICENSE",
    main.replace(/^\.\//, ""),
    "dist/webview/main.js",
    "dist/webview/settings.js",
    "dist/webview/tool-views.js",
    "dist/webview/styles.css",
    "dist/webview/codicon.css",
    "dist/webview/codicon.ttf",
    "dist/webview/file-icons-manifest.json",
    "dist/webview/file-icons/file.svg",
    "resources/icon.png",
    "resources/icon.svg",
    "resources/icon-color.svg",
  ];
  const inventory = new Set(files);
  for (const file of required) {
    if (!inventory.has(file)) violations.push(`Missing required file: ${file}`);
  }
  return violations;
}

/** Validates the manifest's translation placeholders against the English catalog.
 *
 * @param manifest the parsed package manifest
 * @param nls the parsed package.nls.json
 * @returns one violation per placeholder key missing from the catalog, sorted
 */
export function manifestViolations(manifest, nls) {
  const keys = new Set();
  // Collect every string that is exactly one %key% placeholder, wherever it sits.
  const visit = (value) => {
    if (typeof value === "string") {
      const match = /^%(.+)%$/.exec(value);
      if (match) {
        keys.add(match[1]);
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item);
      }
      return;
    }
    if (value && typeof value === "object") {
      for (const item of Object.values(value)) {
        visit(item);
      }
    }
  };
  visit(manifest);
  return [...keys]
    .filter((key) => !Object.hasOwn(nls, key))
    .sort()
    .map((key) => `Missing translation key: ${key}`);
}

/** Collects the placeholder names of a translated string, such as `{0}`.
 *
 * @param text the translated string
 * @returns the placeholder names, sorted
 */
function placeholders(text) {
  return [...text.matchAll(/\{(\d+)\}/g)].map((match) => match[1]).sort();
}

/** Validates one translation catalog against its English original.
 *
 * @param english the parsed English catalog, whose keys are the source text
 * @param translated the parsed translation
 * @param name the catalog file name, used in the messages
 * @returns one violation per mismatched placeholder set and per key the English catalog no longer has
 */
export function catalogViolations(english, translated, name) {
  const violations = [];
  for (const [key, text] of Object.entries(english)) {
    // A missing key falls back to the English text at runtime, so it only warns.
    if (!Object.hasOwn(translated, key)) {
      console.warn(`check-package: ${name} untranslated: ${key}`);
      continue;
    }
    // The library shows a text whose placeholders do not match as it is, so a mismatch fails.
    const expected = placeholders(text).join(" ");
    const actual = placeholders(translated[key]).join(" ");
    if (expected !== actual) {
      violations.push(
        `Placeholder mismatch in ${name}: expected [${expected}], got [${actual}]: ${key}`,
      );
    }
  }
  // A key English no longer has is never looked up, so it is stale text that should go.
  for (const key of Object.keys(translated)) {
    if (!Object.hasOwn(english, key)) {
      violations.push(`Unknown key in ${name}: ${key}`);
    }
  }
  return violations.sort();
}

/** Lists every translation catalog with the English catalog it translates.
 *
 * @returns the English and translated paths, relative to the root
 */
function translatedCatalogs() {
  const catalog = (dir, pattern, english) =>
    readdirSync(join(root, dir))
      .filter((file) => pattern.test(file))
      .map((file) => [english, join(dir, file)]);
  return [
    ...catalog("l10n", /^bundle\.l10n\.[\w-]+\.json$/, "l10n/bundle.l10n.json"),
    ...catalog(".", /^package\.nls\.[\w-]+\.json$/, "package.nls.json"),
  ];
}

/** Validates the installed CLI's inventory against the runtime package contract. */
function main() {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const nls = JSON.parse(readFileSync(join(root, "package.nls.json"), "utf8"));
  const violations = manifestViolations(manifest, nls);
  // Every translation keeps the placeholders of the text it translates.
  for (const [english, translated] of translatedCatalogs()) {
    const read = (file) => JSON.parse(readFileSync(join(root, file), "utf8"));
    violations.push(...catalogViolations(read(english), read(translated), translated));
  }
  // Use the installed CLI directly: no bunx/npx network fallback, and no --json (unsupported by ls).
  const stdout = execFileSync(
    "node",
    [join(root, "node_modules/@vscode/vsce/vsce"), "ls", "--no-dependencies"],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  const files = stdout.split(/\r?\n/).filter(Boolean);
  violations.push(...packageViolations(files, manifest.main));
  if (violations.length > 0) {
    console.error("Package violations:\n");
    for (const violation of violations) {
      console.error(`  - ${violation}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(`check-package: ${files.length} files checked, no violations.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`check-package: ${error.message}`);
    process.exitCode = 1;
  }
}
