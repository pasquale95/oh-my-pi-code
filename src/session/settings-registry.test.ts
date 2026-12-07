// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { allSettings } from "./settings-registry";

describe("settings-registry", () => {
  test("every key is namespaced under omp.", () => {
    for (const definition of allSettings()) {
      expect(definition.key.startsWith("omp.")).toBe(true);
    }
  });

  test("keys are unique", () => {
    const keys = allSettings().map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
