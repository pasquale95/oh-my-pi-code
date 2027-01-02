// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { SubagentSnapshot } from "../../../protocol/host-state";
import {
  AgentStatus,
  agentStatusLabel,
  type AGENT_STATUS,
} from "../../components/AgentStatus/AgentStatus";
import { FixedModel } from "../../composer/FixedModel/FixedModel";
import { ProfileChip } from "../../composer/ProfileChip/ProfileChip";
import type { ModelCatalog } from "../../composer/hooks/use-model-name";
import { formatDuration } from "../../helpers/format";

/**
 * Shows one worker's status icon, name and agent profile, with the model it runs
 * on at the right end once omp reports them. A worker the CLI has registered
 * opens its own transcript when clicked; the surrounding list listens for the
 * click through the row's `data-subagent-id`.
 *
 * @param name the name the row shows for the worker
 * @param state the worker's lifecycle state, or unavailable when unknown
 * @param worker authoritative worker lifecycle data when available
 * @param catalog the catalog supplying the model's display name, when available
 * @param isJob whether the row is a background job, which has no activity line
 * @returns one worker row
 */
export function TaskWorkerRow({
  name,
  state,
  worker,
  catalog,
  isJob = false,
}: {
  name: string;
  state: keyof typeof AGENT_STATUS;
  worker?: SubagentSnapshot;
  catalog?: ModelCatalog;
  isJob?: boolean;
}): ReactNode {
  // A live worker shows its intent (or tool) followed by the programs its bash call runs.
  // A finished one shows how it ended and how long it ran.
  const activity = (
    state === "pending" || state === "running"
      ? [worker?.lastIntent ?? worker?.currentTool, worker?.currentCommands]
      : [agentStatusLabel(state), worker?.durationMs && formatDuration(worker.durationMs)]
  )
    .filter(Boolean)
    .join(" · ");

  // The status icon carries the state; the profile follows the name and the model ends the line.
  // The activity line always has content, so a subagent's row never changes height.
  const content = (
    <>
      <span className="omp-subagent-head">
        <AgentStatus status={state} />
        <span className="omp-subagent-name">{name}</span>
        {worker ? <ProfileChip agent={worker.agent} /> : null}
        {worker?.model ? <FixedModel catalog={catalog} model={worker.model} /> : null}
      </span>
      {isJob ? null : (
        <span className="omp-subagent-activity">
          {activity || <span className="omp-running-dots" aria-hidden />}
        </span>
      )}
    </>
  );

  // Only a worker with a registry id has a transcript to open.
  return worker ? (
    <button
      type="button"
      className="omp-subagent"
      data-status={state}
      data-subagent-id={worker.id}
      title={l10n.t("Open {0}", name)}
    >
      {content}
    </button>
  ) : (
    <div className="omp-subagent" data-status={state}>
      {content}
    </div>
  );
}
