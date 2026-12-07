// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { profileName } from "../helpers/agent-profiles";

/**
 * Names the agent profile a subagent runs as, filled with a colour of its own
 * for each built-in profile.
 *
 * @param agent the profile name omp reported
 * @returns the profile chip
 */
export function ProfileChip({ agent }: { agent: string }): ReactNode {
  return (
    <span
      className="omp-agent-chip omp-profile-chip"
      data-agent={agent}
      title={l10n.t("Agent profile")}
    >
      {profileName(agent)}
    </span>
  );
}
