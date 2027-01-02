// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";
import type { WaitedJob } from "../helpers/background-jobs";
import { TaskWorkerRow } from "../TaskWorkerRow/TaskWorkerRow";

/**
 * Lists the background jobs a wait is for, one line each with its state.
 *
 * @param jobs the jobs, in omp's order
 * @returns the list
 */
export function WaitedJobs({ jobs }: { jobs: readonly WaitedJob[] }): ReactNode {
  return (
    <div className="omp-waited-jobs omp-subagents">
      {jobs.map((job) => (
        <TaskWorkerRow key={job.id} name={job.name} state={job.status} isJob />
      ))}
    </div>
  );
}
