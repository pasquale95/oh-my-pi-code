// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { HostSnapshot, PendingForm, PendingFormField } from "../../src/protocol/host-state";
import type { BtwTopic, RpcSessionState } from "../../src/protocol/omp";

/**
 * Builds the settled, connected host snapshot most view tests start from.
 *
 * @param overrides fields this test cares about
 * @returns a fresh snapshot
 */
export function readySnapshot(overrides: Partial<HostSnapshot> = {}): HostSnapshot {
  // Start from an idle connection with nothing to render, then apply the test's state.
  return {
    connectionState: "ready",
    isActiveTabAttachable: false,
    entries: [],
    branchableEntryIds: [],
    activeTools: [],
    subagents: [],
    btwTopics: [],
    pendingApprovals: [],
    pendingGenericRequests: [],
    availableCommands: [],
    activeModeToggles: [],
    unavailableModeToggles: [],
    isStreaming: false,
    pendingQueue: [],
    conversationRevision: 0,
    ...overrides,
  };
}

/**
 * Builds the settled session state most view tests start from.
 *
 * @param overrides fields this test cares about
 * @returns a fresh session state
 */
export function settledSession(overrides: Partial<RpcSessionState> = {}): RpcSessionState {
  // Default to a named, settled session with no model, goal or pending work.
  return {
    sessionId: "session-1",
    thinkingLevel: undefined,
    isStreaming: false,
    isCompacting: false,
    steeringMode: "all",
    followUpMode: "all",
    interruptMode: "immediate",
    continueShortcuts: [".", "c"],
    autoCompactionEnabled: false,
    fastModeEnabled: false,
    fastModeActive: false,
    planModeEnabled: false,
    extendedContextEnabled: false,
    computerActive: false,
    dictationAvailable: true,
    advisorEnabled: false,
    advisors: [],
    slowModeSupported: false,
    slowModeEnabled: false,
    hasPendingAsyncWork: false,
    isSettled: true,
    queuedMessages: { steering: [], followUp: [], liveSteered: 0 },
    modelPresets: { names: [], active: null },
    compactionBoundaries: null,
    goal: null,
    loop: null,
    paused: false,
    tokensPerSecond: null,
    messageCount: 0,
    queuedMessageCount: 0,
    todoPhases: [],
    ...overrides,
  };
}

/**
 * Builds one required choice field, the shape omp's ask tool sends per question.
 *
 * @param question the question text
 * @param labels option labels, in order; none starts checked
 * @param multi whether the user may pick more than one option
 * @returns a field offering the options and a free-text Other answer
 */
export function choiceField(
  question: string,
  labels: readonly string[],
  multi = false,
): PendingFormField {
  return {
    question,
    context: [],
    field: {
      kind: "choice",
      name: question,
      multi,
      select: false,
      other: true,
      label: [],
      required: true,
      options: labels.map((text) => ({
        value: text,
        label: [{ text }],
        checked: false,
        disabled: false,
      })),
    },
  };
}

/**
 * Builds a pending form request that views and hosts can show and answer.
 *
 * @param requestId the wire id of the form request
 * @param fields the form's questions; one "Continue?" choice by default
 * @returns the pending form
 */
export function pendingForm(
  requestId: string,
  fields: readonly PendingFormField[] = [choiceField("Continue?", ["Yes"])],
): PendingForm {
  return { requestId, fields };
}

/**
 * Builds one side-question topic as omp reports it.
 *
 * @param overrides fields this test cares about
 * @returns a fresh, completed topic
 */
export function btwTopic(overrides: Partial<BtwTopic> = {}): BtwTopic {
  // A finished one-turn topic that opened at the epoch.
  return {
    id: "topic-1",
    leafId: null,
    question: "What is this?",
    answer: "An answer.",
    status: "complete",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}
