// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { RpcSessionState } from "./omp";

/**
 * Read the official preset state, allowing for older CLIs that omit it.
 *
 * @param state the session state from get_state, if available
 * @returns the reported presets, or an empty list with no active preset
 */
export function modelPresetsOf(
  state: Partial<Pick<RpcSessionState, "modelPresets">> | undefined,
): RpcSessionState["modelPresets"] {
  const reported = state?.modelPresets;
  if (!reported) {
    return { names: [], active: null };
  }

  // Validate the wire values before the picker or command handler uses them.
  const { names, active } = reported;

  return {
    names: Array.isArray(names)
      ? names.filter((name): name is string => typeof name === "string" && name.length > 0)
      : [],
    active: typeof active === "string" && active.length > 0 ? active : null,
  };
}
