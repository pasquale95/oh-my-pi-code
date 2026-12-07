// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";
import type { SubagentSnapshot } from "../../../protocol/host-state";
import type { HostStore } from "../../state/store";
import { FixedModel } from "../FixedModel/FixedModel";
import { ProfileChip } from "../ProfileChip/ProfileChip";
import { RoleChip } from "../RoleChip/RoleChip";

/**
 * Shows what the subagent on screen runs with, in the dock where the main chat
 * has its model and thinking pickers: the model and thinking level as fixed
 * values, because no command changes them for a running subagent, then its
 * agent profile and model role as chips.
 *
 * @param store looks up the model's display name in omp's catalog
 * @param subagent the model, thinking level, profile and role the subagent reported
 * @returns the readout card and chips
 */
export function SubagentReadout({
  store,
  subagent,
}: {
  store: HostStore;
  subagent: Partial<Pick<SubagentSnapshot, "model" | "thinkingLevel" | "agent" | "modelRole">>;
}): ReactNode {
  // The profile says what kind of agent this is; the role says which configured model it uses.
  return (
    <>
      <FixedModel catalog={store} model={subagent.model} thinkingLevel={subagent.thinkingLevel} />
      {subagent.agent ? <ProfileChip agent={subagent.agent} /> : null}
      {subagent.modelRole ? <RoleChip role={subagent.modelRole} /> : null}
    </>
  );
}
