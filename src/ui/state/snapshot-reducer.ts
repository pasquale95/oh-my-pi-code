// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { HostDelta, HostSnapshot } from "../../protocol/host-state";

/**
 * Applies an authoritative delta without changing the original snapshot.
 *
 * @param snapshot the current authoritative snapshot
 * @param delta the change received from the host
 * @returns the updated snapshot
 */
export function applyDelta(snapshot: HostSnapshot, delta: HostDelta): HostSnapshot {
  switch (delta.kind) {
    case "connectionState":
      return {
        ...snapshot,
        connectionState: delta.value,
        processExit: delta.processExit,
        connectionError: delta.connectionError,
      };
    case "sessionState":
      return { ...snapshot, sessionState: delta.value };
    case "entriesReplaced":
      return {
        ...snapshot,
        entries: delta.entries,
        branchableEntryIds: delta.branchableEntryIds,
        earlierHistory: delta.earlierHistory,
        streamingMessage: undefined,
        activeTools: [],
      };
    case "branchableEntryIds":
      return { ...snapshot, branchableEntryIds: delta.value };
    case "entriesAppended":
      return { ...snapshot, entries: [...snapshot.entries, ...delta.entries] };
    case "entryReplaced":
      return {
        ...snapshot,
        entries: snapshot.entries.map((entry) =>
          entry.id === delta.entry.id ? delta.entry : entry,
        ),
      };
    case "streamingMessage":
      return { ...snapshot, streamingMessage: delta.value };
    case "activeTools":
      return { ...snapshot, activeTools: delta.value };
    case "subagents":
      return { ...snapshot, subagents: delta.value };
    case "btwTopics":
      return { ...snapshot, btwTopics: delta.value };
    case "btwTopic": {
      // Replace the topic in place; a new one goes in newest first by opening time.
      const topic = delta.value;
      const index = snapshot.btwTopics.findIndex((candidate) => candidate.id === topic.id);
      const btwTopics =
        index === -1
          ? [...snapshot.btwTopics, topic].toSorted((a, b) => b.createdAt - a.createdAt)
          : snapshot.btwTopics.with(index, topic);

      return { ...snapshot, btwTopics };
    }
    case "btwOpenTopic":
      return { ...snapshot, btwOpenTopicId: delta.value };
    case "skills":
      return { ...snapshot, skills: delta.value };
    case "statusLine":
      return { ...snapshot, statusLine: delta.value };
    case "widgets":
      return { ...snapshot, widgets: delta.value };
    case "advisorWait":
      return { ...snapshot, advisorWait: delta.value };
    case "pendingApprovals":
      return { ...snapshot, pendingApprovals: delta.value };
    case "pendingAsk":
      return { ...snapshot, pendingAsk: delta.value };
    case "pendingGenericRequests":
      return { ...snapshot, pendingGenericRequests: delta.value };
    case "availableCommands":
      return { ...snapshot, availableCommands: delta.value };
    case "activeFile":
      return {
        ...snapshot,
        activeFile: delta.value,
        isActiveTabAttachable: delta.isActiveTabAttachable,
      };
    case "streaming":
      return { ...snapshot, isStreaming: delta.value };
    case "pendingQueue":
      return { ...snapshot, pendingQueue: delta.value };
    case "activeModeToggles":
      return { ...snapshot, activeModeToggles: delta.value };
    case "unavailableModeToggles":
      return { ...snapshot, unavailableModeToggles: delta.value };
    case "composerRestore":
      return { ...snapshot, composerRestore: delta.value };
    case "dictation":
      return { ...snapshot, dictation: delta.value };
    case "subagentView":
      return { ...snapshot, subagentView: delta.value };
    case "conversationRevision":
      return { ...snapshot, conversationRevision: delta.value };
  }

  // Changes to the subagent view mean nothing once it has been closed.
  const view = snapshot.subagentView;
  if (!view) {
    return snapshot;
  }
  switch (delta.kind) {
    case "subagentEntriesAppended":
      return {
        ...snapshot,
        subagentView: {
          ...view,
          entries: [...view.entries, ...delta.entries],
          senders: { ...view.senders, ...delta.senders },
        },
      };
    case "subagentEntryReplaced":
      return {
        ...snapshot,
        subagentView: {
          ...view,
          entries: view.entries.map((entry) => (entry.id === delta.entry.id ? delta.entry : entry)),
        },
      };
    case "subagentStreamingMessage":
      return { ...snapshot, subagentView: { ...view, streamingMessage: delta.value } };
    case "subagentActiveTools":
      return { ...snapshot, subagentView: { ...view, activeTools: delta.value } };
    case "subagentTodoPhases":
      return { ...snapshot, subagentView: { ...view, todoPhases: delta.value } };
    case "subagentQueue":
      return { ...snapshot, subagentView: { ...view, queue: delta.value } };
  }
}
