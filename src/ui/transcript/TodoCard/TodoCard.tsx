// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import type { RpcSessionState } from "../../../protocol/omp";
import { StepDetails } from "../StepDetails/StepDetails";
import { TodoPhases } from "../TodoPhases/TodoPhases";

/**
 * Shows the checklist returned by one Todo call as a read-only tool card.
 *
 * @param phases the phases belonging to this historical snapshot
 * @returns the checklist with phase totals and static task-status icons
 */
export function TodoCard({ phases }: { phases: RpcSessionState["todoPhases"] }): ReactNode {
  return (
    <section className="omp-todo-snapshot" aria-label={l10n.t("Todo snapshot")}>
      <StepDetails
        summary={
          <>
            <span className="omp-tool-name">Todo</span>
            <span className="omp-thinking-chev" aria-hidden />
          </>
        }
      >
        <div className="omp-tool-io omp-todo-phases">
          <TodoPhases phases={phases} />
        </div>
      </StepDetails>
    </section>
  );
}
