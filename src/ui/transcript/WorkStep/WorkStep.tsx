// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useContext, type ReactNode } from "react";
import { StepWholeContext, WorkContext } from "../helpers/work-context";
import { useFocusWithin } from "../hooks/use-focus-within";
import { OperationIcon } from "../OperationIcon/OperationIcon";
import { WorkHead } from "../WorkHead/WorkHead";

/**
 * One step of the agent's work: a tool call or a thought, marked by its icon. The first step of a
 * run also draws the run's head. A held step stays mounted while hidden, so its disclosures, output
 * and scroll offsets survive, and a step that holds keyboard focus is never hidden.
 *
 * @param stepKey the step's key in its turn's layout
 * @param icon the step's codicon
 * @param label the step's name and state for assistive technology
 * @param state the lifecycle state that colors the icon
 * @param toolName the invoked tool, absent for a thought
 * @param children the step's content
 * @returns the step, after its run's head when it opens the run
 */
export function WorkStep({
  stepKey,
  icon,
  label,
  state,
  toolName,
  children,
}: {
  stepKey: string;
  icon: string;
  label: string;
  state: string;
  toolName?: string;
  children: ReactNode;
}): ReactNode {
  const work = useContext(WorkContext);
  const placement = work?.placements.get(stepKey);
  const [hasFocus, focusProps] = useFocusWithin();
  const isOpen = placement !== undefined && work!.openRuns.has(placement.run.id);

  // A thought continues the line above it only while the thought before it shows.
  const joinsPrevious = placement?.joinsPrevious && (isOpen || !placement.isPreviousHeld);

  return (
    <>
      {placement?.isFirst ? (
        <WorkHead
          run={placement.run}
          isOpen={isOpen}
          isWalking={work!.isWalking}
          onToggle={() => work!.toggleRun(placement.run.id)}
        />
      ) : null}
      <div
        className={`omp-operation omp-work-step${toolName === undefined ? "" : " omp-flow-card"}`}
        data-omp-card-state={state}
        data-operation={toolName === undefined ? "thinking" : undefined}
        data-tool-call-id={toolName === undefined ? undefined : stepKey}
        data-tool-name={toolName}
        data-joins-previous={joinsPrevious || undefined}
        data-joins-next={placement?.joinsNext || undefined}
        data-run-end={placement?.isLast || undefined}
        hidden={placement?.isHeld && !isOpen && !hasFocus}
        {...focusProps}
      >
        <OperationIcon icon={icon} label={label} />
        <StepWholeContext value={placement?.isWhole ?? true}>{children}</StepWholeContext>
      </div>
    </>
  );
}
