#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// Enforces the layer dependency table in docs/developer-guide.md by parsing
// imports. Fails CI on violation. The single most valuable check in the repo.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const srcRoot = join(root, "src");

// Layer -> allowed internal layer prefixes. "vscode" and node builtins are
// handled by special-case rules below, not listed here.
const LAYER_RULES = {
  protocol: [],
  ports: ["protocol"],
  rpc: ["protocol", "ports"],
  application: ["protocol", "ports", "rpc", "session"],
  session: ["protocol", "ports", "rpc"],
  ide: ["application", "protocol", "ports", "session"],
  ui: ["protocol"],
};

const NODE_BUILTIN_PREFIXES = [
  "node:",
  "fs",
  "path",
  "child_process",
  "crypto",
  "stream",
  "os",
  "util",
];

/**
 * Returns the top-level source layer containing a file.
 *
 * @param filePath the source file path
 * @returns the source layer name
 */
function layerOf(filePath) {
  const rel = relative(srcRoot, filePath).replaceAll("\\", "/");
  const [first] = rel.split("/");
  return first;
}

/**
 * Lists production TypeScript files under a directory.
 *
 * @param dir the directory to traverse
 * @returns production TypeScript file paths
 */
function listFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      out.push(...listFiles(full));
    } else if (
      /\.(ts|tsx)$/.test(entry) &&
      !entry.endsWith(".test.ts") &&
      !entry.endsWith(".test.tsx")
    ) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Extracts module specifiers from import and export declarations.
 *
 * @param source the source text to inspect
 * @returns imported and re-exported specifiers
 */
function extractImports(source) {
  const importRegex = /(?:import|export)\s+(?:[^'"]*?from\s+)?["']([^"']+)["']/g;
  const specifiers = [];
  let match;
  while ((match = importRegex.exec(source))) {
    specifiers.push(match[1]);
  }
  return specifiers;
}

/**
 * Resolves a relative module specifier to its internal source layer.
 *
 * @param specifier the module specifier
 * @param fromFile the importing file path
 * @returns the target layer, if it is internal
 */
function resolveInternalLayer(specifier, fromFile) {
  if (!specifier.startsWith(".")) {
    return undefined;
  }
  const resolved = join(dirname(fromFile), specifier);
  const rel = relative(srcRoot, resolved).replaceAll("\\", "/");
  if (rel.startsWith("..")) {
    return undefined;
  }
  const [first] = rel.split("/");
  return first;
}

/**
 * Adds violations for port interfaces and their implementing classes.
 *
 * @param source the source text to inspect
 * @param layer the source layer
 * @param relFile the file path relative to the repository
 * @param violations the collected violations
 */
function checkPortNaming(source, layer, relFile, violations) {
  if (layer === "ports") {
    for (const match of source.matchAll(/^\s*(?:export\s+)?interface\s+([A-Za-z]\w*)/gm)) {
      if (!match[1].endsWith("Port")) {
        violations.push(`${relFile}: port interface "${match[1]}" must end with "Port"`);
      }
    }
  }

  for (const match of source.matchAll(
    /^\s*(?:export\s+)?class\s+([A-Za-z]\w*)\s+implements\s+([^{]+)\{/gm,
  )) {
    if (/\b[A-Za-z]\w*Port\b/.test(match[2]) && !match[1].endsWith("Adapter")) {
      violations.push(
        `${relFile}: adapter "${match[1]}" implements a port and must end with "Adapter"`,
      );
    }
  }
}

/** Checks source files against the dependency-layer rules. */
function main() {
  const files = listFiles(srcRoot).filter((f) => f !== join(srcRoot, "extension.ts"));
  const violations = [];

  for (const file of files) {
    const layer = layerOf(file);
    const source = readFileSync(file, "utf8");
    const specifiers = extractImports(source);
    const relFile = relative(root, file);
    checkPortNaming(source, layer, relFile, violations);

    for (const specifier of specifiers) {
      if (specifier === "vscode") {
        const isAllowed = layer === "ide";
        if (!isAllowed) {
          violations.push(
            `${relFile}: imports "vscode" but layer "${layer}" may not (only src/ide/** and src/extension.ts may)`,
          );
        }
        continue;
      }

      if (
        layer === "ui" &&
        NODE_BUILTIN_PREFIXES.some((p) => specifier === p || specifier.startsWith(p))
      ) {
        violations.push(
          `${relFile}: imports node builtin "${specifier}" but src/ui/** may import no node builtin`,
        );
        continue;
      }

      const targetLayer = resolveInternalLayer(specifier, file);
      if (!targetLayer || targetLayer === layer) {
        continue;
      }

      const allowed = LAYER_RULES[layer] ?? [];
      if (!allowed.includes(targetLayer)) {
        violations.push(
          `${relFile}: layer "${layer}" imports from "${targetLayer}" (./${specifier}), which is not in its allowed list [${allowed.join(", ")}]`,
        );
      }
    }
  }

  if (violations.length > 0) {
    console.error("Layer violations found:\n");
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    console.error(
      `\n${violations.length} violation(s). See docs/developer-guide.md "Dependency flow".`,
    );
    process.exit(1);
  }

  console.log(`check-layers: ${files.length} files checked, no violations.`);
}

main();
