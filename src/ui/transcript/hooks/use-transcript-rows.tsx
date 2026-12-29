// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useMemo, useRef, type ReactNode } from "react";
import type { MessageEntry, WireMessage } from "../../../protocol/omp";
import type { ModelCatalog } from "../../composer/hooks/use-model-name";
import type { HostStore } from "../../state/store";
import { AdvisorEvent } from "../AdvisorEvent/AdvisorEvent";
import { CompactionEvent } from "../CompactionEvent/CompactionEvent";
import { MessageRow } from "../MessageRow/MessageRow";
import { ModeDivider } from "../ModeDivider/ModeDivider";
import { NoticeEvent } from "../NoticeEvent/NoticeEvent";
import { ToolCard } from "../ToolCard/ToolCard";
import { WorkFlow } from "../WorkFlow/WorkFlow";
import { isJobRunning } from "../helpers/background-jobs";
import { groupTranscriptTurns } from "../helpers/group-transcript-turns";
import { selectRowTools, type RowTools } from "../helpers/select-row-tools";
import { toolIcon } from "../helpers/tool-icons";
import { turnUsages } from "../helpers/turn-usage";
import { messageWorkItems, thoughtKey, type WorkItem } from "../helpers/work-runs";
import type { TranscriptSnapshot } from "./use-transcript-state";
import type { TranscriptTools } from "./use-transcript-tools";

/**
 * Rendered prompt and the operations that follow it.
 */
interface RenderedTurn {
  // The prompt entry id, or the initial unprompted history id.
  id: string;
  // The user message that starts this turn, absent before the first prompt.
  prompt?: ReactNode;
  // Completed visible operations, without the independently changing live tail.
  rows: ReactNode[];
  // The same rows reduced to the steps and breaks that decide their runs.
  items: WorkItem[];
  // Whether the earlier-history control sits before this turn's prompt.
  earlierBefore?: boolean;
}

/**
 * Identity shared by a live preview and its next authoritative assistant entry.
 */
interface StreamingRow {
  // Unique mounted-row key, unaffected by new text, tools, or timestamps.
  key: string;
  // Last assistant entry before the preview, unaffected by temporary user echoes.
  previousAssistant?: MessageEntry;
  // First appended assistant entry completing this preview, if it has arrived.
  entry?: MessageEntry;
}

/**
 * Inputs that can affect row content, presentation, or mounted identity.
 */
interface TranscriptRowsOptions {
  // Host connection used to confirm user file references.
  store?: HostStore;
  // Immutable history and live activity selected by the transcript subscription.
  snapshot: TranscriptSnapshot;
  // Replacement identity, distinct from ordinary append and streaming updates.
  transcriptRevision: number;
  // Tool indexes whose relevant subsets are selected for each message.
  tools: TranscriptTools;
  // Initial presentation preference for reasoning disclosures.
  collapseThinking: boolean;
  // Tool calls waiting for explicit user approval.
  attentionToolCallIds: ReadonlySet<string>;
  // Stable editor navigation callback used by message content.
  onOpenFile: (path: string, line?: number) => void;
  // Stable request for a read-only snapshot of a tool's input or output.
  onOpenToolOutput: (toolCallId: string, section: "input" | "output") => void;
  // Catalog that names the models of Task workers.
  catalog: ModelCatalog;
  // Stable request to start a new session from a persisted user message.
  onBranchMessage: (displayId: string) => void;
  // Whether session changes are closed right now, which disables branching.
  branchDisabled: boolean;
  // Invalidates rendered file mentions after the icon manifest loads.
  fileIconsRevision: number;
  // Where shown earlier history ends: the entry whose row the control precedes, and the control itself.
  earlierSplit?: { beforeEntryId: string; node: ReactNode };
}

/**
 * Prefers a tool call identity when no live-row key has already been assigned.
 *
 * @param message the historical message to identify
 * @param fallback the authoritative entry id for messages without a tool call
 * @returns a stable sibling key for this historical row
 */
function messageRowKey(message: WireMessage, fallback: string): string {
  const toolCall =
    message.role === "assistant"
      ? message.content.find((part) => part.type === "toolCall")
      : undefined;

  return toolCall ? `assistant-tool:${toolCall.id}` : fallback;
}

/**
 * Selects a message's tool resources, retaining the previous selection's references when unchanged.
 *
 * @param selections per-message selections from earlier renders
 * @param message the message to select resources for
 * @param toolResults tool results correlated by toolCallId
 * @param toolApprovals pending approval controls keyed by call id
 * @param activeTools tool executions in the current turn, keyed by call id
 * @param subagents workers attached to tool calls
 * @returns the message's tool resources, also stored in the cache
 */
function selectCached(
  selections: WeakMap<WireMessage, RowTools>,
  message: WireMessage,
  toolResults: TranscriptTools["toolResults"],
  toolApprovals: TranscriptTools["toolApprovals"],
  activeTools: TranscriptTools["activeTools"],
  subagents: TranscriptSnapshot["subagents"],
): RowTools {
  const selected = selectRowTools(
    message,
    toolResults,
    toolApprovals,
    activeTools,
    subagents,
    selections.get(message),
  );
  selections.set(message, selected);

  return selected;
}

/**
 * Inputs of the live tail: the streaming preview and active tools without a rendered call.
 */
interface LiveTailOptions {
  // The preview to show, absent once its authoritative entry has arrived.
  previewMessage?: WireMessage;
  // Mounted key of the preview row.
  previewKey?: string;
  // Per-message tool selections shared with historical rows.
  selections: WeakMap<WireMessage, RowTools>;
  // Live activity of the transcript.
  snapshot: TranscriptSnapshot;
  // Tool indexes the preview's resources are selected from.
  tools: TranscriptTools;
  // Whether the last user turn is still running.
  isTurnActive: boolean;
  collapseThinking: boolean;
  attentionToolCallIds: ReadonlySet<string>;
  onOpenFile: (path: string, line?: number) => void;
  onOpenToolOutput: (toolCallId: string, section: "input" | "output") => void;
  catalog: ModelCatalog;
  fileIconsRevision: number;
}

/**
 * Builds the changing live rows: the streaming reply and active tools not yet in history.
 *
 * @param options the live inputs and presentation preferences
 * @returns the keyed live rows, in display order
 */
function renderLiveTail({
  previewMessage,
  previewKey,
  selections,
  snapshot,
  tools,
  isTurnActive,
  collapseThinking,
  attentionToolCallIds,
  onOpenFile,
  onOpenToolOutput,
  catalog,
  fileIconsRevision,
}: LiveTailOptions): ReactNode[] {
  const { toolResults, renderedToolCallIds, activeTools, toolApprovals } = tools;
  const tail: ReactNode[] = [];

  // The streaming reply shows until its completed entry takes over its key.
  if (previewMessage) {
    const selected = selectCached(
      selections,
      previewMessage,
      toolResults,
      toolApprovals,
      activeTools,
      snapshot.subagents,
    );
    tail.push(
      <MessageRow
        key={previewKey}
        rowKey={previewKey}
        message={previewMessage}
        {...selected}
        collapseThinking={collapseThinking}
        isTurnActive={isTurnActive}
        isStreaming={isTurnActive}
        onOpenFile={onOpenFile}
        onOpenToolOutput={onOpenToolOutput}
        catalog={catalog}
        fileIconsRevision={fileIconsRevision}
      />,
    );
  }

  // Active tools with no result or rendered call get standalone cards.
  for (const tool of snapshot.activeTools) {
    if (toolResults.has(tool.toolCallId) || renderedToolCallIds.has(tool.toolCallId)) {
      continue;
    }
    tail.push(
      <ToolCard
        key={tool.toolCallId}
        toolCallId={tool.toolCallId}
        name={tool.name}
        args={tool.args}
        partialResult={tool.partialResult}
        executionState={isTurnActive ? "running" : "interrupted"}
        attention={attentionToolCallIds.has(tool.toolCallId)}
        approval={toolApprovals.get(tool.toolCallId)}
        subagents={snapshot.subagents}
        onOpenFile={onOpenFile}
        onOpenToolOutput={onOpenToolOutput}
        catalog={catalog}
      />,
    );
  }

  return tail;
}

/**
 * Caches historical rows and builds only the changing live tail on text updates.
 *
 * Per-message selections retain their references when another call changes. The live
 * row keeps its key when its completed entry arrives, preserving disclosure state.
 * Replacing the transcript starts independent preview tracking rather than completing
 * the old preview from restored history.
 *
 * @param store host connection that confirms user file references
 * @param snapshot authoritative transcript fields, with immutable entries and messages
 * @param transcriptRevision replacement revision that invalidates live-preview tracking
 * @param tools correlated results, active calls, visible identities, and approval controls
 * @param collapseThinking initial expanded state for readable reasoning disclosures
 * @param attentionToolCallIds calls waiting for explicit approval, including standalone active calls
 * @param onOpenFile stable callback opening message file references in the editor
 * @param onOpenToolOutput stable callback opening a read-only snapshot of a tool's input or output
 * @param catalog stable catalog naming the models of Task workers
 * @param onBranchMessage stable callback starting a new session from a persisted user message
 * @param branchDisabled whether session changes are closed right now
 * @param fileIconsRevision refresh revision for file mentions after their manifest loads
 * @returns cached completed turns, the last turn with its live reply and unmatched active tools, and
 * what decides how the last turn's steps fold
 */
export function useTranscriptRows({
  store,
  snapshot,
  transcriptRevision,
  tools,
  collapseThinking,
  attentionToolCallIds,
  onOpenFile,
  onOpenToolOutput,
  catalog,
  onBranchMessage,
  branchDisabled,
  fileIconsRevision,
  earlierSplit,
}: TranscriptRowsOptions) {
  // Keep mounted identity and per-row resources local to this conversation.
  const { toolResults, renderedToolCallIds, activeTools, toolApprovals } = tools;
  // Messages other agents wrote to a subagent carry a sender label.
  const senders = snapshot.subagentView?.senders;
  const branchableEntryIds = useMemo(
    () => new Set(snapshot.branchableEntryIds),
    [snapshot.branchableEntryIds],
  );
  // One branch callback per entry keeps memoized rows intact across tool and worker updates.
  const branchCallbacks = useMemo(
    () => new Map<string, () => void>(),
    [onBranchMessage, transcriptRevision],
  );
  const selections = useRef(new WeakMap<WireMessage, RowTools>());
  const completedKeys = useRef(new WeakMap<MessageEntry, string>());
  const streamingRow = useRef<StreamingRow | undefined>(undefined);
  const previousMessage = useRef<WireMessage | undefined>(undefined);
  const nextStreamingKey = useRef(0);
  const rowRevision = useRef(transcriptRevision);
  if (rowRevision.current !== transcriptRevision) {
    streamingRow.current = undefined;
    previousMessage.current = undefined;
    rowRevision.current = transcriptRevision;
  }

  // Resolve the assistant boundary only when history changes, never on live text updates.
  const previousAssistant = useMemo(() => {
    for (let index = snapshot.entries.length - 1; index >= 0; index--) {
      const entry = snapshot.entries[index]!;
      // Anchor completion to the last assistant message; temporary user echoes can disappear.
      if (entry.type === "message" && entry.message.role === "assistant") {
        return entry;
      }
    }

    return undefined;
  }, [snapshot.entries]);

  // Give each new preview a stable row key and completion boundary, retaining both across text updates.
  const message = snapshot.streamingMessage;
  if (
    message &&
    (!previousMessage.current ||
      (streamingRow.current?.entry && message !== previousMessage.current))
  ) {
    streamingRow.current = {
      key: `streaming:${nextStreamingKey.current++}`,
      previousAssistant,
    };
  }
  previousMessage.current = message;
  const isTurnActive =
    snapshot.isStreaming &&
    (snapshot.connectionState === "ready" || snapshot.connectionState === "streaming");

  // Group history only when its entries or represented tool calls actually change.
  const groupedTurns = useMemo(
    () => groupTranscriptTurns(snapshot.entries, renderedToolCallIds, earlierSplit?.beforeEntryId),
    [snapshot.entries, renderedToolCallIds, earlierSplit?.beforeEntryId],
  );

  // What each finished run took, shown under the reply that ends it.
  const usages = useMemo(() => turnUsages(groupedTurns), [groupedTurns]);

  // Reuse historical row elements on text-only updates instead of selecting every row's resources again.
  const turns = useMemo(() => {
    // Echo removal can shift indexes, so locate the saved assistant by its stable reference.
    const live = streamingRow.current;
    const completionBoundary = live?.previousAssistant
      ? snapshot.entries.indexOf(live.previousAssistant)
      : -1;

    /**
     * Selects only this row's resources and retains a finalized preview's mounted key.
     *
     * @param entry the authoritative message entry to render
     * @param index its position in history, or -1 for a user prompt
     * @param isActive whether this assistant message belongs to the current active turn
     * @returns the memoized message row with stable per-call inputs
     */
    const renderMessage = (entry: MessageEntry, index: number, isActive: boolean): ReactNode => {
      // omp appends the current preview's assistant completion in protocol order.
      if (live && !live.entry && index > completionBoundary && entry.message.role === "assistant") {
        completedKeys.current.set(entry, live.key);
        live.entry = entry;
      }
      const selected = selectCached(
        selections.current,
        entry.message,
        toolResults,
        toolApprovals,
        activeTools,
        snapshot.subagents,
      );

      // Only a message the CLI persisted can become a new session's starting point.
      const branchable = branchableEntryIds.has(entry.id);
      let onBranch = branchable ? branchCallbacks.get(entry.id) : undefined;
      if (branchable && !onBranch) {
        onBranch = () => onBranchMessage(entry.id);
        branchCallbacks.set(entry.id, onBranch);
      }

      const rowKey = completedKeys.current.get(entry) ?? messageRowKey(entry.message, entry.id);

      return (
        <MessageRow
          key={rowKey}
          rowKey={rowKey}
          message={entry.message}
          {...selected}
          collapseThinking={collapseThinking}
          isTurnActive={entry.message.role === "assistant" && isActive}
          timestamp={entry.timestamp}
          turnUsage={usages.get(entry)}
          onOpenFile={onOpenFile}
          onOpenToolOutput={onOpenToolOutput}
          catalog={catalog}
          onBranch={onBranch}
          branchDisabled={branchDisabled}
          fileIconsRevision={fileIconsRevision}
          sender={senders?.[entry.id]}
          store={store}
        />
      );
    };

    // Preserve protocol grouping while rendering only rows whose own inputs changed.
    return groupedTurns.map((turn, turnIndex): RenderedTurn => ({
      id: turn.id,
      prompt: turn.prompt ? renderMessage(turn.prompt, -1, false) : undefined,
      earlierBefore: turn.earlierBefore,
      rows: turn.rows.map((row): ReactNode =>
        row.kind === "advisor" ? (
          <AdvisorEvent key={row.entries[0]!.id} entries={row.entries} onOpenFile={onOpenFile} />
        ) : row.kind === "compaction" ? (
          <CompactionEvent key={row.entry.id} entry={row.entry} onOpenFile={onOpenFile} />
        ) : row.kind === "notice" ? (
          <NoticeEvent key={row.entry.id} entry={row.entry} onOpenFile={onOpenFile} />
        ) : row.kind === "divider" ? (
          <ModeDivider key={row.entry.id} entry={row.entry} />
        ) : row.kind === "earlier" ? (
          earlierSplit?.node
        ) : (
          renderMessage(row.entry, row.index, isTurnActive && turnIndex === groupedTurns.length - 1)
        ),
      ),
      // Read after the rows above, which give a finished preview its mounted key.
      items: turn.rows.flatMap((row): WorkItem[] =>
        row.kind === "message"
          ? messageWorkItems(
              completedKeys.current.get(row.entry) ??
                messageRowKey(row.entry.message, row.entry.id),
              row.entry.message,
              toolResults,
              activeTools,
            )
          : [{ kind: "break" }],
      ),
    }));
  }, [
    groupedTurns,
    usages,
    store,
    senders,
    snapshot.entries,
    snapshot.subagents,
    toolResults,
    toolApprovals,
    activeTools,
    isTurnActive,
    collapseThinking,
    onOpenFile,
    onOpenToolOutput,
    catalog,
    onBranchMessage,
    branchDisabled,
    branchableEntryIds,
    branchCallbacks,
    fileIconsRevision,
    transcriptRevision,
    earlierSplit?.node,
  ]);

  // A step that waits for the user or for its subagents stays whole wherever it sits.
  const pinnedKey = JSON.stringify([
    ...toolApprovals.keys(),
    ...attentionToolCallIds,
    ...snapshot.activeTools.flatMap((tool) =>
      tool.name === "ask" && !toolResults.has(tool.toolCallId) ? [tool.toolCallId] : [],
    ),
    ...snapshot.subagents.flatMap((worker) =>
      worker.status === "running" && worker.parentToolCallId ? [worker.parentToolCallId] : [],
    ),
  ]);
  const pinned = useMemo(() => new Set<string>(JSON.parse(pinnedKey)), [pinnedKey]);

  // Only the last part of the streaming reply is still being written.
  const previewMessage = message && !streamingRow.current?.entry ? message : undefined;
  const lastPart = previewMessage?.role === "assistant" ? previewMessage.content.length - 1 : -1;
  const isThinking =
    previewMessage?.role === "assistant" && previewMessage.content[lastPart]?.type === "thinking";

  // A command that went to the background runs on after its call returned, and even after its turn.
  // A Task goes by its workers, which are pinned above.
  const runningJobsKey = useMemo(
    () =>
      JSON.stringify(
        [...toolResults].flatMap(([id, result]) =>
          result.toolName !== "task" && isJobRunning(result) ? [id] : [],
        ),
      ),
    [toolResults],
  );
  const runningJobs = useMemo(() => new Set<string>(JSON.parse(runningJobsKey)), [runningJobsKey]);

  // Output and text arrive all the time, so the set changes only when a step starts or stops.
  const runningKey = JSON.stringify([
    ...runningJobs,
    ...(isTurnActive
      ? [
          ...[...activeTools.keys()].filter((id) => !toolResults.has(id)),
          ...(isThinking ? [thoughtKey(streamingRow.current!.key, lastPart)] : []),
        ]
      : []),
  ]);
  const running = useMemo(() => new Set<string>(JSON.parse(runningKey)), [runningKey]);

  // Reuse earlier turn wrappers while only the live tail changes, avoiding repeated history mapping.
  const history = useMemo(
    () =>
      turns.slice(0, -1).flatMap((turn): ReactNode[] =>
        turn.prompt || turn.rows.length > 0
          ? [
              // The control is a sibling, so a turn keeps the same element identity as the last turn.
              ...(turn.earlierBefore ? [earlierSplit?.node] : []),
              <div className="omp-turn" key={turn.id}>
                {turn.prompt}
                <WorkFlow items={turn.items} pinned={pinned} running={runningJobs} isActive={false}>
                  {turn.rows}
                </WorkFlow>
              </div>,
            ]
          : [],
      ),
    [turns, pinned, runningJobs, earlierSplit?.node],
  );

  // Keep live and finalized rows in the same keyed child list within the last turn.
  const tail = renderLiveTail({
    previewMessage,
    previewKey: streamingRow.current?.key,
    selections: selections.current,
    snapshot,
    tools,
    isTurnActive,
    collapseThinking,
    attentionToolCallIds,
    onOpenFile,
    onOpenToolOutput,
    catalog,
    fileIconsRevision,
  });

  // The live rows continue the last turn's runs.
  const lastTurn = turns[turns.length - 1]!;
  const items = [
    ...lastTurn.items,
    ...(previewMessage
      ? messageWorkItems(streamingRow.current!.key, previewMessage, toolResults, activeTools)
      : []),
    ...snapshot.activeTools.flatMap((tool): WorkItem[] =>
      toolResults.has(tool.toolCallId) || renderedToolCallIds.has(tool.toolCallId)
        ? []
        : [
            {
              kind: "step",
              key: tool.toolCallId,
              icon: toolIcon(tool.name, tool.args),
            },
          ],
    ),
  ];

  // The control is only placed in the timeline when the grouping found the split.
  const earlierPlaced = groupedTurns.some(
    (turn) => turn.earlierBefore || turn.rows.some((row) => row.kind === "earlier"),
  );

  return {
    history,
    lastTurn,
    tail,
    items,
    pinned,
    running,
    isTurnActive,
    earlierPlaced,
  };
}
