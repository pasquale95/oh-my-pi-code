// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { createContext } from "react";
import type { StepPlacement, ThoughtBlock } from "./work-runs";

/** What a turn tells the steps mounted inside its messages. */
interface WorkContextValue {
  // Each step's place in its run, by step key.
  readonly placements: ReadonlyMap<string, StepPlacement>;
  // Runs whose held steps the reader opened.
  readonly openRuns: ReadonlySet<string>;
  // Shows or hides a run's held steps.
  readonly toggleRun: (id: string) => void;
  // Whether the live run's pi walks, which it does not while the agent waits.
  readonly isWalking: boolean;
}

/** The turn around a step; absent outside a transcript turn, where steps stand on their own. */
export const WorkContext = createContext<WorkContextValue | undefined>(undefined);

/** The turn's joined thoughts by the key of their first; absent outside a transcript turn. */
export const ThoughtsContext = createContext<ReadonlyMap<string, ThoughtBlock> | undefined>(
  undefined,
);

/** Whether the step around a disclosure shows whole; a disclosure outside a run does. */
export const StepWholeContext = createContext(true);
