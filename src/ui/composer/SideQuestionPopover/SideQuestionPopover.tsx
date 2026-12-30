// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useMemo, type ReactNode, type Ref, type RefCallback } from "react";
import { isCommandPrompt, splitInject } from "../../../protocol/btw-inject";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { BtwTopic, BtwTurn, ToolResultMessage } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import { slideOutRef } from "../../helpers/motion";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";
import { ActivityIndicator } from "../../transcript/ActivityIndicator/ActivityIndicator";
import { TypingContext } from "../../transcript/helpers/work-context";
import { useFollowScroll } from "../../transcript/hooks/use-transcript-scroll";
import { useTypingState } from "../../transcript/hooks/use-typing-state";
import { MessageRow } from "../../transcript/MessageRow/MessageRow";
import { OperationIcon } from "../../transcript/OperationIcon/OperationIcon";
import { isTopicRunning, statusLabel, topicTurns, turnMessages } from "../helpers/side-questions";

const NO_TURNS: readonly BtwTurn[] = [];

// Side answers call no tools, so no message has a tool result to show.
const NO_TOOL_RESULTS: ReadonlyMap<string, ToolResultMessage> = new Map();

// The running answer shows the same activity row as the main transcript.
const RUNNING_ACTIVITY = {
  connectionState: "streaming",
  pendingAsk: undefined,
  pendingApprovals: [],
  pendingGenericRequests: [],
  sessionState: undefined,
  isStreaming: true,
} as const;

/**
 * Renders one question and its answer as a transcript turn, with the transcript's own message
 * components, which also show a failure, then a stopped turn's status as the flow's last operation.
 * A finished latest answer that drafted a steering prompt shows it as a card the user can send.
 *
 * @param turn the question and the answer so far
 * @param onSendPrompt asks the host to send this turn's steering prompt; only the latest turn gets it
 * @returns the rendered turn
 */
function ThreadTurn({
  turn,
  onSendPrompt,
}: {
  turn: BtwTurn;
  onSendPrompt?: () => void;
}): ReactNode {
  // Only the latest finished answer offers its block; earlier blocks stay plain text, as in omp.
  const offersPrompt = onSendPrompt !== undefined && turn.status === "complete";
  const { user, assistant, inject } = useMemo(() => {
    const inject = offersPrompt ? splitInject(turn.answer, turn.question) : undefined;
    const shown = inject ? { ...turn, answer: inject.before + inject.after } : turn;

    return { ...turnMessages(shown), inject };
  }, [turn, offersPrompt]);
  // The transcript has no stopped-answer line, so only these statuses get one here.
  const ending =
    turn.status === "cancelled" || turn.status === "interrupted"
      ? statusLabel(turn.status)
      : undefined;

  return (
    <div className="omp-turn">
      <MessageRow
        message={user}
        toolResults={NO_TOOL_RESULTS}
        collapseThinking={false}
        timestamp={new Date(turn.createdAt).toISOString()}
      />
      <div className="omp-turn-flow">
        <MessageRow
          message={assistant}
          toolResults={NO_TOOL_RESULTS}
          collapseThinking={false}
          isStreaming={turn.status === "running"}
        />
        {inject && onSendPrompt ? (
          <div className="omp-message-row" data-role="assistant">
            <div className="omp-side-question-inject">
              <span className="omp-side-question-inject-label">
                {l10n.t("Prompt for the agent")}
              </span>
              <p className="omp-side-question-inject-text">{inject.prompt}</p>
              {isCommandPrompt(inject.prompt) ? (
                <span className="omp-side-question-inject-label">
                  {l10n.t("A command is not sent from a side question.")}
                </span>
              ) : (
                <button
                  type="button"
                  className="omp-primary-button omp-side-question-inject-send"
                  onClick={onSendPrompt}
                >
                  <Icon name="send" />
                  {l10n.t("Send to agent")}
                </button>
              )}
            </div>
          </div>
        ) : null}
        {ending ? (
          <div className="omp-message-row" data-role="assistant">
            <div className="omp-operation" data-omp-card-state="neutral">
              <OperationIcon icon="circle-slash" />
              <span className="omp-operation-status">{ending}</span>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Selects the open topic itself, so its answer tokens render only this popover.
 *
 * @param snapshot the rendered host snapshot
 * @returns the open topic, or undefined while none is open
 */
function selectOpenTopic(snapshot: HostSnapshot | undefined): BtwTopic | undefined {
  return snapshot?.btwTopics.find((topic) => topic.id === snapshot.btwOpenTopicId);
}

/**
 * Shows the open side-question topic above the composer: its opening question, a Stop button
 * while its latest answer runs, and every turn of the thread laid out like the main transcript.
 * Like the transcript, the thread follows new text only while the reader is at its bottom, and
 * asking a follow-up returns there. The composer owns dismissal and focus, so the popover never
 * closes itself on outside events or takes focus.
 *
 * @param store the host store holding the open topic and receiving Stop
 * @param density the transcript's spacing preset, so the thread matches the main chat
 * @param onClose closes the popover
 * @param onSent returns focus to the composer after a steering prompt is sent
 * @param stopRef hands off focus when the Stop button goes away
 * @param closeRef receives focus when the focused Stop button goes away
 * @returns the thread popover, or nothing while no topic is open
 */
export function SideQuestionPopover({
  store,
  density,
  onClose,
  onSent,
  stopRef,
  closeRef,
}: {
  store: HostStore;
  density: "comfortable" | "compact";
  onClose: () => void;
  onSent: () => void;
  stopRef?: RefCallback<HTMLButtonElement>;
  closeRef?: Ref<HTMLButtonElement>;
}): ReactNode {
  const topic = useHostSelector(store, selectOpenTopic);
  const turns = topic ? topicTurns(topic) : NO_TURNS;
  const latest = turns.at(-1);
  const { scrollRef, contentRef, onScroll } = useFollowScroll(
    false,
    [latest?.answer, latest?.status],
    0,
    turns.length,
  );
  const typing = useTypingState();
  if (!topic) {
    return null;
  }
  const running = isTopicRunning(topic);

  /**
   * Asks the host to send the latest turn's steering prompt to the main agent. Only the host closes
   * the topic, and only when it accepts, so a refused stale click never closes a newer popup.
   */
  const sendPrompt = () => {
    store.sendBtwPrompt(topic.id, turns.length - 1);
    onSent();
  };

  return (
    <div
      ref={slideOutRef}
      className="omp-popover omp-side-question-popover"
      role="dialog"
      aria-label={l10n.t("Side question")}
      tabIndex={-1}
    >
      <div className="omp-control-header">
        <h2 className="omp-control-title omp-side-question-title" title={topic.question}>
          <Icon name="comment-discussion" />
          <span className="omp-side-question-heading">{topic.question}</span>
        </h2>
        <span className="omp-side-question-actions">
          {running ? (
            <button
              ref={stopRef}
              type="button"
              className="omp-secondary-button omp-stop-button"
              aria-label={l10n.t("Stop the side question")}
              title={l10n.t("Stop the side question ({0})", "Esc")}
              onClick={() => store.cancelBtw(topic.id)}
            >
              <Icon name="debug-stop" />
              {l10n.t("Stop")}
            </button>
          ) : null}
          <button
            ref={closeRef}
            type="button"
            className="omp-icon-button"
            aria-label={l10n.t("Close side question")}
            title={l10n.t("Close side question")}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </span>
      </div>
      <div
        ref={scrollRef}
        className={`omp-transcript omp-density-${density} omp-side-question-thread`}
        onScroll={onScroll}
      >
        <div
          ref={contentRef}
          className="omp-transcript-content"
          data-activity={running ? "" : undefined}
        >
          <TypingContext value={typing}>
            {turns.map((turn, index) => (
              <ThreadTurn
                key={index}
                turn={turn}
                onSendPrompt={index === turns.length - 1 ? sendPrompt : undefined}
              />
            ))}
          </TypingContext>
        </div>
        {running ? <ActivityIndicator snapshot={RUNNING_ACTIVITY} /> : null}
      </div>
    </div>
  );
}
