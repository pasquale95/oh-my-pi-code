// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { RpcSessionState } from "./omp";

/**
 * The preset list omp reports in `get_state`, when it reports one.
 *
 * @param names saved preset names, in the order omp reports them
 * @param active the preset the session is on, or `null` when it is on none
 */
export interface ModelPresetsState {
  readonly names: readonly string[];
  readonly active: string | null;
}

/**
 * Reads the model presets omp reports in `get_state`.
 *
 * The pinned omp predates the field, so a missing or malformed value
 * means no presets rather than an error; a newer omp fills it in
 * automatically. Names and the active preset stay exactly as omp
 * reports them.
 *
 * @param state the session state from `get_state`, or `undefined` before it arrives
 * @returns the reported preset names and active preset, or an empty list and `null`
 */
export function modelPresetsOf(state: RpcSessionState | undefined): ModelPresetsState {
  const reported = (state as { modelPresets?: unknown } | undefined)?.modelPresets;
  if (!reported || typeof reported !== "object" || Array.isArray(reported)) {
    return { names: [], active: null };
  }
  const { names, active } = reported as { names?: unknown; active?: unknown };
  return {
    names: Array.isArray(names)
      ? names.filter((name): name is string => typeof name === "string" && name.length > 0)
      : [],
    active: typeof active === "string" && active.length > 0 ? active : null,
  };
}
