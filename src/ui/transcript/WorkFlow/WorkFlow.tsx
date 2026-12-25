// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { ThoughtsContext, WorkContext } from "../helpers/work-context";
import {
  foldWaits,
  isSameWork,
  joinThoughts,
  layoutWork,
  type ThoughtBlock,
  type WorkItem,
} from "../helpers/work-runs";

/**
 * The operations of one turn. It groups the agent's steps into runs across message boundaries and
 * tells every mounted step how to show, so the rows themselves never move or remount when a run
 * grows, folds or ends.
 *
 * @param items the turn's steps and breaks in display order
 * @param pinned keys of the steps that must stay whole
 * @param running keys of the steps under way right now, absent for a finished turn
 * @param isActive whether the turn is still running
 * @param isWalking whether the live run's pi walks
 * @param children the turn's rows
 * @returns the turn's flow
 */
export function WorkFlow({
  items,
  pinned,
  running,
  isActive,
  isWalking,
  children,
}: {
  items: readonly WorkItem[];
  pinned: ReadonlySet<string>;
  running?: ReadonlySet<string>;
  isActive: boolean;
  isWalking: boolean;
  children: ReactNode;
}): ReactNode {
  // Streamed text rebuilds the items without changing them, so keep the list the steps know.
  const stable = useRef(items);
  if (!isSameWork(stable.current, items)) {
    stable.current = items;
  }
  const work = stable.current;
  const { placements, folded } = useMemo(() => {
    const flow = foldWaits(work, pinned);

    // A command the agent waits for stays whole, even with a thought after it.
    const whole = isActive ? new Set([...pinned, ...flow.awaited]) : pinned;

    return {
      placements: layoutWork(flow.items, isActive, whole, running),
      folded: flow.folded,
    };
  }, [work, isActive, pinned, running]);

  // Streamed reasoning has its own context, so new text leaves the other steps alone.
  const thoughts = useRef<ReadonlyMap<string, ThoughtBlock>>(undefined);
  thoughts.current = joinThoughts(
    foldWaits(items, pinned).items,
    isActive,
    running,
    thoughts.current,
  );

  // Remember which runs the reader opened for as long as the turn is on screen.
  const [openRuns, setOpenRuns] = useState<ReadonlySet<string>>(() => new Set());
  const toggleRun = useCallback((id: string) => {
    setOpenRuns((current) => {
      const next = new Set(current);
      if (!next.delete(id)) {
        next.add(id);
      }

      return next;
    });
  }, []);
  const context = useMemo(
    () => ({ placements, folded, openRuns, toggleRun, isWalking }),
    [placements, folded, openRuns, toggleRun, isWalking],
  );

  return (
    <WorkContext value={context}>
      <ThoughtsContext value={thoughts.current}>
        <div className="omp-turn-flow">{children}</div>
      </ThoughtsContext>
    </WorkContext>
  );
}
