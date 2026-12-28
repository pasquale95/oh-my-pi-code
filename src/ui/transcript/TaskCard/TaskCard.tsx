// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { SubagentSnapshot } from "../../../protocol/host-state";
import type { ModelCatalog } from "../../composer/hooks/use-model-name";
import { subagentName } from "../../helpers/subagent-name";
import { StepDetails } from "../StepDetails/StepDetails";
import { TaskWorkerRow } from "../TaskWorkerRow/TaskWorkerRow";

type TaskArguments = Record<string, unknown>;

/** Reads structured tool arguments without trusting their shape.
 *
 * @param value the original tool argument value
 * @returns the parsed arguments, or an empty object when malformed
 */
function record(value: unknown): TaskArguments {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as TaskArguments)
    : {};
}

/**
 * Shows assignments and authoritative worker activity under their launching call.
 *
 * @param args original Task arguments, including shared context
 * @param subagents workers belonging to this call
 * @param status the launch lifecycle state (`running`, `pending`, …), never its display label
 * @param catalog the catalog supplying the workers' model names, when available
 * @returns expandable assignment rows
 */
export function TaskCard({
  args,
  subagents,
  status,
  catalog,
}: {
  args: unknown;
  subagents: readonly SubagentSnapshot[];
  status: string;
  catalog?: ModelCatalog;
}): ReactNode {
  // Keep submitted assignments visible before lifecycle events arrive.
  const input = record(args);
  const tasks = Array.isArray(input.tasks)
    ? input.tasks.map(record)
    : typeof input.task === "string"
      ? [input]
      : [];
  const rows = tasks.map((task, index) => ({
    task,
    worker: subagents.find((worker) => worker.index === index),
    index,
  }));
  for (const worker of subagents) {
    if (!rows.some((row) => row.worker?.id === worker.id)) {
      rows.push({ task: {}, worker, index: worker.index });
    }
  }

  return (
    <div className="omp-task-snapshot">
      <StepDetails
        summary={
          <>
            <span className="omp-tool-name">Task</span>
            <span className="omp-tool-intent">{typeof input.i === "string" ? input.i : ""}</span>
            <span className="omp-thinking-chev" aria-hidden />
          </>
        }
      >
        <div className="omp-tool-io omp-todo-phases omp-subagents">
          {rows.length === 0 ? (
            <span className="omp-operation-status">
              {status === "running"
                ? l10n.t("Starting agents…")
                : l10n.t("No agent activity available.")}
            </span>
          ) : null}
          {rows.map(({ task, worker, index }) => {
            // A launch still running stands for workers the CLI has not reported yet.
            const workerState =
              worker?.status ??
              (status === "running" || status === "pending" ? "pending" : "unavailable");
            const agent =
              worker?.agent ??
              (typeof task.agent === "string"
                ? task.agent
                : typeof input.agent === "string"
                  ? input.agent
                  : "agent");

            // A registered worker goes by the name the CLI gave it; until then, by the requested one.
            return (
              <TaskWorkerRow
                key={index}
                name={
                  worker
                    ? subagentName(worker.id)
                    : typeof task.name === "string"
                      ? task.name
                      : agent
                }
                state={workerState}
                worker={worker}
                catalog={catalog}
              />
            );
          })}
        </div>
      </StepDetails>
    </div>
  );
}
