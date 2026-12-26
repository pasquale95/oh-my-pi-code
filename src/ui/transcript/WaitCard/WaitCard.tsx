// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";
import type { WaitedJob } from "../helpers/background-jobs";
import { StepDetails } from "../StepDetails/StepDetails";
import { TaskWorkerRow } from "../TaskWorkerRow/TaskWorkerRow";

/**
 * Lists the background jobs a wait is for, one line each with its state.
 *
 * @param title the wait's heading
 * @param status the text beside the heading
 * @param jobs the jobs, in omp's order
 * @returns the expandable list
 */
export function WaitCard({
  title,
  status,
  jobs,
}: {
  title: string;
  status: string;
  jobs: readonly WaitedJob[];
}): ReactNode {
  return (
    <div className="omp-task-snapshot">
      <StepDetails
        summary={
          <>
            <span className="omp-tool-name">{title}</span>
            <span className="omp-tool-intent">{status}</span>
            <span className="omp-thinking-chev" aria-hidden />
          </>
        }
      >
        <div className="omp-tool-io omp-todo-phases omp-subagents">
          {jobs.map((job) => (
            <TaskWorkerRow key={job.id} name={job.name} state={job.status} />
          ))}
        </div>
      </StepDetails>
    </div>
  );
}
