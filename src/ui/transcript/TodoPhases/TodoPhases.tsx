// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { RpcSessionState } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import { todoProgress } from "../helpers/todo";

type TodoStatus = RpcSessionState["todoPhases"][number]["tasks"][number]["status"];

/**
 * One row per status omp's Todo tool emits: its codicon and the aria label
 * that carries the status for assistive tech.
 */
const STATUS: Record<TodoStatus, { icon: string }> = {
  pending: { icon: "circle-outline" },
  in_progress: { icon: "play-circle" },
  completed: { icon: "pass-filled" },
  abandoned: { icon: "circle-slash" },
};

/**
 * Names a task status for assistive tech.
 *
 * @param status the status omp emitted
 * @returns the translated status label
 */
function statusLabel(status: TodoStatus): string {
  switch (status) {
    case "pending":
      return l10n.t("Pending");
    case "in_progress":
      return l10n.t("In progress");
    case "completed":
      return l10n.t("Completed");
    case "abandoned":
      return l10n.t("Abandoned");
  }
}

/**
 * Lists a Todo plan: each phase with its closed and total task counts, then
 * its tasks with static status icons.
 *
 * @param phases the plan's phases; phases without tasks are left out
 * @returns the phase list, or a short note when no phase has tasks
 */
export function TodoPhases({ phases }: { phases: RpcSessionState["todoPhases"] }): ReactNode {
  // Empty phases have no task progress to display.
  const visiblePhases = phases.filter((phase) => phase.tasks.length > 0);
  if (visiblePhases.length === 0) {
    return <span>{l10n.t("No tasks.")}</span>;
  }

  return visiblePhases.map((phase) => {
    const { closed, total } = todoProgress([phase]);

    return (
      <div className="omp-todo-phase" key={phase.name}>
        <div className="omp-todo-phase-header">
          <span>{phase.name}</span>
          <span className="omp-todo-phase-count">
            {closed}/{total}
          </span>
        </div>
        <ul className="omp-todo-tasks">
          {phase.tasks.map((task) => {
            const status = STATUS[task.status];

            return (
              <li
                className="omp-todo-task"
                data-status={task.status}
                aria-label={l10n.t("{0}: {1}", statusLabel(task.status), task.content)}
                key={task.content}
              >
                <Icon name={status.icon} />
                <span className="omp-todo-task-content">{task.content}</span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  });
}
