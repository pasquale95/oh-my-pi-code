// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { modelPresetsOf } from "./model-presets";
import type { RpcSessionState } from "./omp";

function stateWithPresets(value: unknown): RpcSessionState {
  return { modelPresets: value } as unknown as RpcSessionState;
}

test("reads preset names and the active preset from get_state", () => {
  expect(modelPresetsOf(stateWithPresets({ names: ["alpha", "team"], active: "team" }))).toEqual({
    names: ["alpha", "team"],
    active: "team",
  });
  expect(modelPresetsOf(stateWithPresets({ names: ["alpha"], active: null }))).toEqual({
    names: ["alpha"],
    active: null,
  });
});

test("returns no presets when omp predates the modelPresets field", () => {
  expect(modelPresetsOf(undefined)).toEqual({ names: [], active: null });
  expect(modelPresetsOf({} as RpcSessionState)).toEqual({ names: [], active: null });
});

test("drops malformed preset data instead of trusting it", () => {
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
