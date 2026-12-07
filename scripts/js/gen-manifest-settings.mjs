#!/usr/bin/env bun
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// Renders session/settings-registry.ts into package.json's
// contributes.configuration and the English descriptions into
// package.nls.json. CI fails if either checked-in file differs
// (see docs/settings.md "Extension settings"). Run with bun
// because it can import the .ts registry directly with no build step.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

const { allSettings } = await import(join(root, "src/session/settings-registry.ts"));

// Every key the generator owns; hand-written manifest keys use other prefixes.
const settingKeyPrefix = "setting.";

/**
 * Converts a registry setting type to its VS Code manifest type.
 *
 * @param def the registry setting definition
 * @returns the corresponding manifest type
 */
function toVscodeType(def) {
  if (def.type === "array") {
    return "array";
  }
  return def.type;
}

/**
 * Renders registry settings as VS Code manifest properties.
 *
 * @param defs the setting definitions to render
 * @returns manifest properties keyed by setting
 */
export function renderProperties(defs) {
  const properties = {};
  // Sorted by key for deterministic output — required for the CI diff check
  // to be meaningful rather than order-flaky.
  const sorted = [...defs].sort((a, b) => a.key.localeCompare(b.key));
  for (const def of sorted) {
    const entry = {
      type: toVscodeType(def),
      default: def.default,
      description: `%${settingKeyPrefix}${def.key}.description%`,
      scope: def.scope,
    };
    if (def.enum) {
      entry.enum = [...def.enum];
    }
    if (def.type === "array") {
      entry.items = { type: "string" };
    }
    properties[def.key] = entry;
  }
  return properties;
}

/**
 * Renders the English text of every setting description as catalog entries.
 *
 * @param defs the setting definitions to render
 * @returns catalog entries keyed by manifest placeholder
 */
export function renderNls(defs) {
  const entries = {};
  // Descriptions are keyed by the full configuration key so each setting owns one entry.
  for (const def of defs) {
    entries[`${settingKeyPrefix}${def.key}.description`] = def.description;
  }
  return entries;
}

/**
 * Renders the whole English catalog: hand-written keys kept, generated descriptions replaced.
 *
 * @param existingNls the parsed package.nls.json currently on disk
 * @param defs the setting definitions to render
 * @returns the file contents, sorted by key with a trailing newline
 */
export function renderCatalog(existingNls, defs) {
  const entries = {};
  // Only the generated prefix is rewritten; the rest of the catalog is authored by hand.
  for (const [key, value] of Object.entries(existingNls)) {
    if (!key.startsWith(settingKeyPrefix)) {
      entries[key] = value;
    }
  }
  // The registry is the source of truth for its own keys, so a removed setting's key goes away.
  Object.assign(entries, renderNls(defs));
  const sorted = {};
  // Sorted so an unchanged registry produces an unchanged file.
  for (const key of Object.keys(entries).sort((a, b) => a.localeCompare(b))) {
    sorted[key] = entries[key];
  }
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

/** Writes the current settings registry to the package manifest and its catalog. */
function main() {
  const defs = allSettings();

  // Regenerate the manifest properties, keeping every other contribution as it is.
  const pkgPath = join(root, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  pkg.contributes ??= {};
  pkg.contributes.configuration ??= {};
  pkg.contributes.configuration.properties = renderProperties(defs);
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

  // Merge the generated descriptions over the hand-written entries.
  const nlsPath = join(root, "package.nls.json");
  const existing = JSON.parse(readFileSync(nlsPath, "utf8"));
  writeFileSync(nlsPath, renderCatalog(existing, defs));

  console.log(
    `gen-manifest-settings: wrote ${defs.length} settings to package.json and package.nls.json`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
