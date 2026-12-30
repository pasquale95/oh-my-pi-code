// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { rolePresentation } from "../helpers/model-roles";

/**
 * Names the model role a Task call picked for a subagent, with the role id in
 * brackets when it differs from the name, for example "Fast (smol)". Each
 * built-in role has its own colour; hovering explains the role.
 *
 * @param role the role id omp reported
 * @param label shorter text to show instead, such as omp's own tag for the role
 * @param isAuto whether omp chose the model because the role has none set, drawn with a dashed line
 * @returns the role chip
 */
export function RoleChip({
  role,
  label,
  isAuto = false,
}: {
  role: string;
  label?: string;
  isAuto?: boolean;
}): ReactNode {
  const { name, description, builtIn } = rolePresentation(role);

  return (
    <span
      className="omp-agent-chip omp-role-chip"
      data-role={role}
      data-auto={isAuto}
      title={
        isAuto
          ? l10n.t("{0} role: {1} omp chose this model, because none is set.", name, description)
          : l10n.t("{0} role: {1}", name, description)
      }
    >
      {label ?? (builtIn ? `${name} (${role})` : name)}
    </span>
  );
}
