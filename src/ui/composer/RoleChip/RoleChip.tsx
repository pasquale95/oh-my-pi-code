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
 * @returns the role chip
 */
export function RoleChip({ role }: { role: string }): ReactNode {
  const { name, description, builtIn } = rolePresentation(role);

  return (
    <span
      className="omp-agent-chip omp-role-chip"
      data-role={role}
      title={l10n.t("{0} role: {1}", name, description)}
    >
      {builtIn ? `${name} (${role})` : name}
    </span>
  );
}
