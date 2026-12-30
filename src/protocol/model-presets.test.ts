// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { modelPresetsOf } from "./model-presets";
import type { RpcSessionState } from "./omp";

test("reads preset names and the active preset from get_state", () => {
  expect(modelPresetsOf({ modelPresets: { names: ["alpha", "team"], active: "team" } })).toEqual({
    names: ["alpha", "team"],
    active: "team",
  });
  expect(modelPresetsOf({ modelPresets: { names: ["alpha"], active: null } })).toEqual({
    names: ["alpha"],
    active: null,
  });
});

test("returns no presets when omp predates the modelPresets field", () => {
  expect(modelPresetsOf(undefined)).toEqual({ names: [], active: null });
  expect(modelPresetsOf({})).toEqual({ names: [], active: null });
});

test("drops malformed preset data instead of trusting it", () => {
  // Simulate invalid responses from the CLI at the wire boundary.
  const stateWithPresets = (value: unknown) => ({
    modelPresets: value as RpcSessionState["modelPresets"],
  });
  expect(modelPresetsOf(stateWithPresets({ names: ["ok", 42, "", null], active: 42 }))).toEqual({
    names: ["ok"],
    active: null,
  });
  expect(modelPresetsOf(stateWithPresets({ names: "alpha", active: "alpha" }))).toEqual({
    names: [],
    active: "alpha",
  });
  expect(modelPresetsOf(stateWithPresets(null))).toEqual({ names: [], active: null });
});
