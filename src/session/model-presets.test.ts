// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readModelPresets, validPresetName } from "./model-presets";

test("only saved preset names reach the picker", async () => {
  const dir = await mkdtemp(join(tmpdir(), "model-presets-"));
  const file = join(dir, "config.yml");
  try {
    expect(await readModelPresets(dir)).toEqual([]);
    await writeFile(join(dir, "config.yaml"), "modelPresets: {fallback: {}}");
    expect(await readModelPresets(dir)).toEqual(["fallback"]);
    await writeFile(
      file,
      "modelPresets:\n  local-1: {modelRoles: {default: private}}\n  cloud: {}\n  bad name: {}",
    );
    expect(await readModelPresets(dir)).toEqual(["local-1", "cloud"]);
    await writeFile(file, "modelPresets: [");
    expect(await readModelPresets(dir)).toEqual([]);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("rejects invalid switch arguments", () => {
  for (const name of ["", 123, "two words", "local\n/exit", "-flag", ["local"]]) {
    expect(validPresetName(name)).toBe(false);
  }
});
