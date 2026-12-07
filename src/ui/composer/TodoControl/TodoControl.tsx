// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { RpcSessionState } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import { usePopover } from "../../components/hooks/use-popover";
import { TodoPhases } from "../../transcript/TodoPhases/TodoPhases";

/**
 * Shows the current plan in a dock popover, the same way the Todo tool card does.
 *
 * @param phases the plan's phases
 * @param progress the closed and total task counts shown beside the title
 * @param onClose called on Escape or a click outside
 * @returns the plan popover
 */
function TodoPopover({
  phases,
  progress,
  onClose,
}: {
  phases: RpcSessionState["todoPhases"];
  progress: string;
  onClose: () => void;
}): ReactNode {
  const { ref } = usePopover<HTMLDivElement>(onClose);

  return (
    <div
      ref={ref}
      className="omp-popover omp-popover-body omp-todo-popover"
      role="dialog"
      aria-label={l10n.t("Todo")}
      tabIndex={-1}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title">
          <Icon name="checklist" />
          {l10n.t("Todo")}
        </h2>
        <span className="omp-control-value">{progress}</span>
      </div>
      <TodoPhases phases={phases} />
    </div>
  );
}

/**
 * Keeps the plan's dock button and its popover together. The dock shows
 * the control only while the plan has open tasks; the button counts the
 * closed tasks against all of them.
 *
 * @param phases the plan's phases
 * @param closed how many tasks are completed or abandoned
 * @param total how many tasks the plan has
 * @param isOpen whether the dock's shared popover state selects the plan
 * @param onToggle toggles the plan while closing any other dock popover
 * @param onClose dismisses the plan on Escape or a click outside
 * @returns the plan button and, while open, its popover without a layout wrapper
 */
export function TodoControl({
  phases,
  closed,
  total,
  isOpen,
  onToggle,
  onClose,
}: {
  phases: RpcSessionState["todoPhases"];
  closed: number;
  total: number;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}): ReactNode {
  const label = l10n.t("Todo: {0} of {1} tasks done", closed, total);

  // The count is visible; the label says the same in words.
  return (
    <>
      <button
        type="button"
        className="omp-dock-chip"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={onToggle}
      >
        <Icon name="checklist" />
        <span aria-hidden>
          {closed}/{total}
        </span>
      </button>
      {isOpen ? (
        <TodoPopover phases={phases} progress={`${closed}/${total}`} onClose={onClose} />
      ) : null}
    </>
  );
}
