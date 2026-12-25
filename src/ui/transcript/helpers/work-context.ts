// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { createContext, type RefObject } from "react";
import type { StepPlacement, ThoughtBlock } from "./work-runs";

/** What a turn tells the steps mounted inside its messages. */
interface WorkContextValue {
  // Each step's place in its run, by step key.
  readonly placements: ReadonlyMap<string, StepPlacement>;
  // Waits that another step stands for, so they draw nothing.
  readonly folded: ReadonlySet<string>;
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

/** What the typed texts of one conversation share. */
export interface TypingState {
  // Whether the conversation is already on screen, so text that mounts now is new.
  readonly isShown: RefObject<boolean>;
  // The texts not fully written yet, in reading order; only the first one is typed.
  readonly queue: object[];
}

/** The conversation's typing; absent outside a transcript, where each text is typed on its own. */
export const TypingContext = createContext<TypingState | undefined>(undefined);

/** Whether the step around a disclosure shows whole; a disclosure outside a run does. */
export const StepWholeContext = createContext(true);

/** Whether the disclosure around a body is open, so costly work can wait until the body shows. */
export const StepOpenContext = createContext(true);
