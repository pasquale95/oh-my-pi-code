// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { HostSnapshot } from "../../../protocol/host-state";
import type { RpcSessionState } from "../../../protocol/omp";
import { directSubagents, isLive } from "./direct-subagents";
import { isAnyTopicRunning } from "./side-questions";

const NO_PHASES: RpcSessionState["todoPhases"] = [];
const NO_SKILLS: readonly string[] = [];

/**
 * The work in flight on the conversation on screen, as plain values. Values
 * survive the copy every message makes on its way from the extension host, so
 * an update about another worker leaves them equal and the dock does not
 * render again. The plan is the object its source carries, which changes only
 * with the session state or the subagent's plan.
 */
export interface WorkSelection {
  // Identifies the open conversation: the subagent's id or the main session's id.
  readonly conversation: string;
  // Id of the open subagent, or undefined for the main chat.
  readonly scope: string | undefined;
  // The open conversation's plan, empty without one.
  readonly todoPhases: RpcSessionState["todoPhases"];
  // How many direct workers of the open conversation are running or waiting to start.
  readonly liveCount: number;
  // How many direct workers the open conversation has spawned, in any status.
  readonly totalCount: number;
  // The skills in the open conversation's context, in load order, empty without any.
  readonly skills: readonly string[];
  // How many side-question topics the main session has; none on a subagent's view.
  readonly sideQuestionCount: number;
  // Whether one of those side questions is answering.
  readonly isSideQuestionRunning: boolean;
}

/**
 * Selects the open conversation's plan and direct workers, so streamed
 * tokens and other workers' progress do not render the dock again.
 *
 * @param snapshot the rendered host snapshot
 * @returns the work shown by the dock's status buttons
 */
export function selectWork(snapshot: HostSnapshot | undefined): WorkSelection {
  // The main chat keeps its plan in the session state.
  const view = snapshot?.subagentView;
  if (!view) {
    const workers = directSubagents(snapshot?.subagents ?? []);
    return {
      conversation: `session:${snapshot?.sessionState?.sessionId ?? ""}`,
      scope: undefined,
      todoPhases: snapshot?.sessionState?.todoPhases ?? NO_PHASES,
      liveCount: workers.filter(isLive).length,
      totalCount: workers.length,
      skills: snapshot?.skills ?? NO_SKILLS,
      sideQuestionCount: snapshot?.btwTopics.length ?? 0,
      isSideQuestionRunning: isAnyTopicRunning(snapshot?.btwTopics ?? []),
    };
  }
  const id = view.path.at(-1);
  if (id === undefined) {
    return {
      conversation: "subagent:",
      scope: undefined,
      todoPhases: NO_PHASES,
      liveCount: 0,
      skills: NO_SKILLS,
      totalCount: 0,
      sideQuestionCount: 0,
      isSideQuestionRunning: false,
    };
  }

  // A subagent has no session state of its own; the host tracks its plan in the view.
  const todoPhases = view.todoPhases ?? NO_PHASES;

  const workers = directSubagents(snapshot?.subagents ?? [], id);
  return {
    conversation: `subagent:${id}`,
    scope: id,
    todoPhases,
    liveCount: workers.filter(isLive).length,
    skills: view.skills ?? NO_SKILLS,
    totalCount: workers.length,
    sideQuestionCount: 0,
    isSideQuestionRunning: false,
  };
}
