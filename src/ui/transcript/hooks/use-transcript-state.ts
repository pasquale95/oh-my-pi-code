// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { HostStore } from "../../state/store";
import { useHostSnapshot } from "../../state/use-host-snapshot";

const TRANSCRIPT_FIELDS = [
  "entries",
  "branchableEntryIds",
  "streamingMessage",
  "activeTools",
  "subagents",
  "pendingApprovals",
  "pendingAsk",
  "pendingGenericRequests",
  "isStreaming",
  "advisorWait",
  "connectionState",
  "sessionState",
  "earlierHistory",
  "subagentView",
] as const;

/**
 * Host fields used by transcript rows, scrolling, approvals, and activity presentation.
 */
export type TranscriptSnapshot = Pick<HostSnapshot, (typeof TRANSCRIPT_FIELDS)[number]>;

const EMPTY_SNAPSHOT: TranscriptSnapshot = {
  entries: [],
  branchableEntryIds: [],
  activeTools: [],
  subagents: [],
  pendingApprovals: [],
  pendingGenericRequests: [],
  isStreaming: false,
  connectionState: "starting",
};

/**
 * Subscribes the transcript to its own immutable fields and prepares stable host intents.
 *
 * Replacement revision is observed separately because a replacement can reuse the same
 * snapshot references while still resetting scroll-follow and live-row tracking.
 * The last preview remains visible across omp's clear-before-append handoff, but is
 * discarded when history changes, the turn stops, or the transcript is replaced.
 *
 * @param store the rendered host store supplying conversation state and receiving user intents
 * @returns selected state, replacement and send revisions, approval attention ids, and stable editor callbacks
 */
export function useTranscriptState(store: HostStore) {
  // Keep unrelated editor and composer updates outside the transcript render boundary.
  const selected = useHostSnapshot(store, TRANSCRIPT_FIELDS) ?? EMPTY_SNAPSHOT;
  const getRevision = useCallback(() => store.transcriptRevision, [store]);
  const transcriptRevision = useSyncExternalStore(store.subscribe, getRevision);
  const getSendRevision = useCallback(() => store.sendRevision, [store]);
  const sendRevision = useSyncExternalStore(store.subscribe, getSendRevision);

  // Keep a completion handoff from unmounting the preview between separate host messages.
  const previous = useRef<
    | {
        // Rendered state from the last selected host update.
        snapshot: TranscriptSnapshot;
        // Replacement revision defining the current transcript.
        revision: number;
        // Source store, preventing a preview from leaking between store instances.
        store: HostStore;
      }
    | undefined
  >(undefined);
  const snapshot = useMemo(() => {
    const prior = previous.current;
    const retainPreview =
      !selected.streamingMessage &&
      selected.isStreaming &&
      (selected.connectionState === "ready" || selected.connectionState === "streaming") &&
      prior?.store === store &&
      prior.revision === transcriptRevision &&
      prior.snapshot.entries === selected.entries &&
      prior.snapshot.streamingMessage?.role === "assistant";
    const next = retainPreview
      ? { ...selected, streamingMessage: prior.snapshot.streamingMessage }
      : selected;
    previous.current = { snapshot: next, revision: transcriptRevision, store };

    return next;
  }, [selected, transcriptRevision, store]);

  // Callbacks retain identity until the host store itself is replaced.
  const onOpenFile = useCallback(
    (path: string, line?: number) => store.sendIntent({ kind: "openFile", path, line }),
    [store],
  );
  const onOpenToolOutput = useCallback(
    (toolCallId: string, section: "input" | "output") =>
      store.sendIntent({ kind: "openToolOutput", toolCallId, section, path: store.viewPath() }),
    [store],
  );
  const onBranchMessage = useCallback(
    (displayId: string) => {
      const sessionId = store.getSnapshot()?.sessionState?.sessionId;
      if (sessionId) {
        store.sendIntent({ kind: "rewindToMessage", sessionId, displayId });
      }
    },
    [store],
  );
  const attentionToolCallIds = useMemo(
    () =>
      new Set(
        snapshot.pendingApprovals.flatMap((approval) =>
          approval.toolCallId === undefined ? [] : [approval.toolCallId],
        ),
      ),
    [snapshot.pendingApprovals],
  );

  return {
    snapshot,
    transcriptRevision,
    sendRevision,
    attentionToolCallIds,
    onOpenFile,
    onOpenToolOutput,
    onBranchMessage,
  };
}
