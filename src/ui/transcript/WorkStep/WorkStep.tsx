// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useContext, type ReactNode } from "react";
import { HeldSteps } from "../HeldSteps/HeldSteps";
import { StepWholeContext, WorkContext } from "../helpers/work-context";
import { useFocusWithin } from "../hooks/use-focus-within";
import { OperationIcon } from "../OperationIcon/OperationIcon";
import { WorkTime } from "../WorkTime/WorkTime";

/**
 * One step of the agent's work: a tool call or a thought, marked by its icon. The first step of a
 * run also draws the counter of held steps, and the last one the time a finished run took. A held
 * step stays mounted while hidden, so its disclosures, output and scroll offsets survive, and a step
 * that holds keyboard focus is never hidden.
 *
 * @param stepKey the step's key in its turn's layout
 * @param icon the step's codicon
 * @param label the step's name and state for assistive technology
 * @param state the lifecycle state that colors the icon
 * @param toolName the invoked tool, absent for a thought
 * @param children the step's content
 * @returns the step with what its place in the run adds, or nothing when another step stands for it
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

  // The command a wait belongs to, or the wait after it, already shows what it is for.
  if (work?.folded.has(stepKey)) {
    return null;
  }

  return (
    <>
      {placement?.isFirst && placement.run.held.length > 0 ? (
        <HeldSteps
          steps={placement.run.held}
          isOpen={isOpen}
          onToggle={() => work!.toggleRun(placement.run.id)}
        />
      ) : null}
      <div
        className={`omp-operation omp-work-step${toolName === undefined ? "" : " omp-flow-card"}`}
        data-omp-card-state={state}
        data-operation={toolName === undefined ? "thinking" : undefined}
        data-tool-call-id={toolName === undefined ? undefined : stepKey}
        data-tool-name={toolName}
        hidden={placement?.isHeld && !isOpen && !hasFocus}
        {...focusProps}
      >
        <OperationIcon icon={icon} label={label} />
        <StepWholeContext value={placement?.isWhole ?? true}>{children}</StepWholeContext>
      </div>
      {placement?.isLast && !placement.run.isLive ? (
        <WorkTime durationMs={placement.run.durationMs} />
      ) : null}
    </>
  );
}
