// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";

/**
 * Checks the name against omp's model preset grammar.
 *
 * @param name untrusted name from settings or the picker
 * @returns whether the name is a single valid command argument
 */
export function validPresetName(name: unknown): name is string {
  return typeof name === "string" && /^[a-zA-Z][\w-]*$/.test(name);
}

/**
 * Lists global preset names without exposing settings to the webview.
 *
 * @param directory global agent settings directory
 * @returns saved names, or an empty list when settings are unavailable
 */
export async function readModelPresets(
  directory = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".omp", "agent"),
): Promise<string[]> {
  try {
    // omp prefers config.yml and accepts config.yaml when the former is missing.
    const source = await readFile(join(directory, "config.yml"), "utf8").catch(
      async (error: unknown) => {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") {
          return await readFile(join(directory, "config.yaml"), "utf8");
        }
        throw error;
      },
    );
    const config: unknown = parse(source, {
      schema: "failsafe",
      maxAliasCount: 0,
    });
    if (!config || typeof config !== "object" || !("modelPresets" in config)) {
      return [];
    }
    const entries = config.modelPresets;
    return entries && typeof entries === "object" && !Array.isArray(entries)
      ? Object.keys(entries).filter(validPresetName)
      : [];
  } catch {
    // Optional settings must never prevent selecting an individual model.
    return [];
  }
}
