// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { memo, useCallback, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { OmpMark } from "../../components/Icon/Icon";
import type { HostStore } from "../../state/store";
import { ApprovalList } from "../ApprovalList/ApprovalList";
import { EarlierHistory } from "../EarlierHistory/EarlierHistory";
import {
  DEFAULT_TRANSCRIPT_PREFERENCES,
  TranscriptPreferencesContext,
  type TranscriptPreferences,
} from "../helpers/transcript-preferences";
import { TypingContext } from "../helpers/work-context";
import { useTranscriptRows } from "../hooks/use-transcript-rows";
import { useTranscriptScroll } from "../hooks/use-transcript-scroll";
import { useTranscriptState } from "../hooks/use-transcript-state";
import { useTranscriptTools } from "../hooks/use-transcript-tools";
import { useTypingState } from "../hooks/use-typing-state";
import { StarCard } from "../StarCard/StarCard";
import { TipCarousel } from "../TipCarousel/TipCarousel";
import { WorkFlow } from "../WorkFlow/WorkFlow";

/**
 * Shows the resting chat surface before a conversation starts.
 *
 * @param store the host store the star card and the tip carousel send their actions through
 * @param showTips whether the tip carousel replaces the static key hints when no star card is shown
 * @param starCardDueAt when the star card may take the place of the tips or key hints, or null for never
 * @returns the brand mark, prompt guidance, and either the star card, the tip carousel or the keys that open a list
 */
function EmptyState({
  store,
  showTips,
  starCardDueAt,
}: {
  store: HostStore;
  showTips: boolean;
  starCardDueAt: number | null;
}): ReactNode {
  // Decide once per start screen so the card never replaces a tip mid-read; any answer changes the due time and removes it.
  const [dueOnOpen] = useState(() =>
    starCardDueAt !== null && Date.now() >= starCardDueAt ? starCardDueAt : null,
  );
  const showStarCard = dueOnOpen !== null && starCardDueAt === dueOnOpen;

  return (
    <div className="omp-empty">
      <span className="omp-empty-mark">
        <OmpMark size={40} />
      </span>
      <div className="omp-empty-lede">{l10n.t("Ready when you are")}</div>
      <div>{l10n.t("Ask a question, or describe a change to make.")}</div>
      {showStarCard ? (
        <StarCard
          onStar={() => store.sendIntent({ kind: "openStarPage" })}
          onLater={() => store.sendIntent({ kind: "snoozeStarCard" })}
          onDismiss={() => store.sendIntent({ kind: "dismissStarCard" })}
        />
      ) : showTips ? (
        <TipCarousel store={store} />
      ) : (
        <div className="omp-empty-hints">
          <span>
            <code>@</code> {l10n.t("files")}
          </span>
          <span>
            <code>#</code> {l10n.t("issues")}
          </span>
          <span>
            <code>/</code> {l10n.t("commands")}
          </span>
          <span>
            <code>$</code> {l10n.t("models")}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Shows conversation history, live replies, reasoning, tools, and pending approvals
 * in the scrolling column between the header and composer.
 *
 * This feature root subscribes only to the host fields its content uses. Historical
 * grouping and row selections stay cached while live text changes. Completed replies
 * retain their live row identity so expanded or collapsed content does not reset.
 *
 * New content follows the bottom only while the reader is already near it. Scrolling
 * upward pauses following, while sending a message or replacing the transcript starts
 * follow mode again.
 * Screen readers receive polite additions rather than repeated history announcements.
 *
 * @param store the rendered host store supplying transcript state and receiving explicit approval and editor intents
 * @param density the comfortable or compact spacing preset applied to the transcript
 * @param showTips whether the empty state shows the tip carousel
 * @param starCardDueAt when the empty state may show the star card, or null for never
 * @param collapseThinking whether readable reasoning disclosures start collapsed; manual disclosure choices are preserved
 * @param preferences reader preferences for tool and thinking previews, kept stable while unchanged
 * @param fileIconsRevision optional refresh revision after the file-icon manifest loads, invalidating cached mentions without remounting rows
 * @returns the scrolling conversation, unmatched approval controls, and current work or waiting indicator
 */
export const Transcript = memo(function Transcript({
  store,
  density,
  showTips = false,
  starCardDueAt = null,
  collapseThinking,
  preferences = DEFAULT_TRANSCRIPT_PREFERENCES,
  fileIconsRevision = 0,
}: {
  store: HostStore;
  density: "comfortable" | "compact";
  showTips?: boolean;
  starCardDueAt?: number | null;
  collapseThinking: boolean;
  preferences?: TranscriptPreferences;
  fileIconsRevision?: number;
}): ReactNode {
  // Feature hooks own subscriptions, tool correlation, and cached row identity.
  const {
    snapshot,
    transcriptRevision,
    sendRevision,
    attentionToolCallIds,
    onOpenFile,
    onOpenToolOutput,
    onBranchMessage,
  } = useTranscriptState(store);
  const tools = useTranscriptTools(snapshot, store);
  const { scrollRef, contentRef, isEmpty, onScroll, holdScroll } = useTranscriptScroll(
    snapshot,
    transcriptRevision,
    sendRevision,
  );

  const typing = useTypingState(transcriptRevision);

  // Showing or hiding earlier history keeps the reader where they are.
  const earlierHistory = snapshot.earlierHistory;
  const expanded = earlierHistory?.expanded;
  const onToggleHistory = useCallback(() => {
    holdScroll();
    store.sendIntent({ kind: "setHistoryExpanded", expanded: !expanded });
  }, [store, holdScroll, expanded]);
  const historyBusy =
    snapshot.isStreaming ||
    snapshot.connectionState !== "ready" ||
    !!snapshot.sessionState?.isCompacting;
  const earlierNode = useMemo(
    () =>
      earlierHistory ? (
        <EarlierHistory
          key="earlier-history"
          count={earlierHistory.count}
          expanded={earlierHistory.expanded}
          disabled={historyBusy}
          onToggle={onToggleHistory}
        />
      ) : null,
    [earlierHistory, historyBusy, onToggleHistory],
  );

  // Shown history ends at the split, so the control sits there; a hidden one stays at the top.
  const { history, lastTurn, tail, items, pinned, running, isTurnActive, earlierPlaced } =
    useTranscriptRows({
      store,
      snapshot,
      transcriptRevision,
      tools,
      collapseThinking,
      attentionToolCallIds,
      onOpenFile,
      onOpenToolOutput,
      catalog: store,
      onBranchMessage,
      branchDisabled:
        snapshot.isStreaming ||
        (snapshot.connectionState !== "ready" && snapshot.connectionState !== "streaming"),
      fileIconsRevision,
      earlierSplit:
        earlierHistory?.expanded && earlierHistory.beforeEntryId
          ? { beforeEntryId: earlierHistory.beforeEntryId, node: earlierNode }
          : undefined,
    });

  // Live and completed operations share one keyed child list so finalization preserves state.
  const lastTurnElement =
    lastTurn.prompt || lastTurn.rows.length || tail.length ? (
      <div className="omp-turn" key={lastTurn.id}>
        {lastTurn.prompt}
        <WorkFlow items={items} pinned={pinned} running={running} isActive={isTurnActive}>
          {[...lastTurn.rows, ...tail]}
        </WorkFlow>
      </div>
    ) : null;

  // Task rows name the subagent they open; one listener here serves every row.
  const onClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const row = (event.target as Element).closest<HTMLElement>("[data-subagent-id]");
      const id = row?.dataset.subagentId;
      if (id) {
        store.sendIntent({
          kind: "openSubagent",
          id,
          path: store.viewPath(),
          revision: store.conversationRevision(),
        });
      }
    },
    [store],
  );
  const subagentView = snapshot.subagentView;

  return (
    <div
      ref={scrollRef}
      className={`omp-transcript omp-density-${density}`}
      onScroll={onScroll}
      onClick={onClick}
      aria-live="polite"
      aria-relevant="additions"
    >
      <TranscriptPreferencesContext value={preferences}>
        {isEmpty && subagentView ? (
          <div className="omp-empty">
            {subagentView.available
              ? l10n.t("No messages yet.")
              : l10n.t("Transcript not available.")}
          </div>
        ) : isEmpty ? (
          <EmptyState store={store} showTips={showTips} starCardDueAt={starCardDueAt} />
        ) : (
          <div className="omp-transcript-content" ref={contentRef}>
            {earlierHistory && !(earlierHistory.expanded && earlierPlaced) ? earlierNode : null}
            <TypingContext value={typing}>
              {[...history, lastTurn.earlierBefore ? earlierNode : null, lastTurnElement]}
            </TypingContext>
          </div>
        )}
        <ApprovalList approvals={tools.unattachedApprovals} store={store} />
      </TranscriptPreferencesContext>
    </div>
  );
});
