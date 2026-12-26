// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useContext, useMemo, useState, type ReactNode } from "react";
import type { ActiveToolSnapshot, SubagentSnapshot } from "../../../protocol/host-state";
import { STEER_TAKEOVER_LABEL } from "../../../protocol/host-state";
import type { ToolResultMessage, WireMessage } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import type { ModelCatalog } from "../../composer/hooks/use-model-name";
import { contentToText } from "../helpers/content-to-text";
import { handleMarkdownLink } from "../helpers/markdown-link";
import { copyText, formatTime } from "../helpers/message-meta";
import { TranscriptPreferencesContext } from "../helpers/transcript-preferences";
import { ThoughtsContext, TypingContext } from "../helpers/work-context";
import { thoughtKey } from "../helpers/work-runs";
import { useTypedText } from "../hooks/use-typed-text";
import { MarkdownBlock } from "../MarkdownBlock/MarkdownBlock";
import { OperationIcon } from "../OperationIcon/OperationIcon";
import { ThinkingBody } from "../ThinkingBody/ThinkingBody";
import { ThinkingDisclosure } from "../ThinkingDisclosure/ThinkingDisclosure";
import { ToolCard } from "../ToolCard/ToolCard";
import { WorkStep } from "../WorkStep/WorkStep";

/**
 * Tells whether a part of a reply is new to the reader, so it is typed from its first letter. A
 * part is new when it joins a conversation that is already on screen. Whether the turn still runs
 * does not matter, because a whole answer often arrives together with the end of its turn.
 *
 * @returns the answer at the time the part mounted
 */
function useIsNew(): boolean {
  const typing = useContext(TypingContext);
  const [isNew] = useState(() => typing?.isShown.current === true);

  return isNew;
}

/**
 * Renders a prose part of a reply, typed out as it arrives, with copy and time actions beside
 * the last one.
 *
 * @param text the markdown prose of this part
 * @param running whether this part is still receiving content
 * @param showActions whether this is the last prose part, which carries the actions
 * @param isStreaming whether the whole message is still streaming
 * @param answerText the reply's full prose, copied by the copy action
 * @param answerTime the formatted start time, absent for a reply without prose
 * @param timestamp the message start time in epoch milliseconds
 * @param turnUsage what the run this reply ends took, absent on other replies
 * @returns the rendered prose part
 */
function AnswerPart({
  text,
  running,
  showActions,
  isStreaming,
  answerText,
  answerTime,
  timestamp,
  turnUsage,
}: {
  text: string;
  running: boolean;
  showActions: boolean;
  isStreaming: boolean;
  answerText: string;
  answerTime?: string;
  timestamp: number;
  turnUsage?: string;
}): ReactNode {
  const isNew = useIsNew();
  const shown = useTypedText(text, isNew || isStreaming, isNew);

  return (
    <div
      className="omp-message-body omp-operation"
      data-omp-card-state={running ? "running" : "neutral"}
    >
      <MarkdownBlock text={shown} isTyping={running || shown.length < text.length} />
      {showActions ? (
        <div
          className="omp-message-meta omp-answer-actions"
          style={isStreaming ? { visibility: "hidden" } : undefined}
          inert={isStreaming}
        >
          <button
            type="button"
            className="omp-icon-button"
            aria-label={l10n.t("Copy message")}
            title={l10n.t("Copy message")}
            onClick={() => copyText(answerText)}
          >
            <Icon name="copy" />
          </button>
          {turnUsage ? <span className="omp-turn-usage">{turnUsage}</span> : null}
          {answerTime ? (
            <time
              dateTime={new Date(timestamp).toISOString()}
              aria-label={l10n.t("Message started")}
            >
              {answerTime}
            </time>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// Joins the texts of a block for typing; reasoning never holds this character.
const THOUGHT_SEPARATOR = "\0";

/**
 * Renders a reasoning part of a reply as a disclosure, typed out as it arrives, or a bare label
 * while it is empty. Thoughts that follow each other show together where the first one stands, so
 * the later ones draw nothing.
 *
 * @param stepKey the thought's key in its turn's layout
 * @param thinking the reasoning text
 * @param running whether this part is still receiving content
 * @param collapseThinking whether collapsed reasoning is hidden
 * @returns the rendered reasoning part, or null when an earlier thought shows it
 */
function ThinkingPart({
  stepKey,
  thinking,
  running,
  collapseThinking,
}: {
  stepKey: string;
  thinking: string;
  running: boolean;
  collapseThinking: boolean;
}): ReactNode {
  const { thinkingPreviewLines } = useContext(TranscriptPreferencesContext);
  const thoughts = useContext(ThoughtsContext);
  const block = thoughts
    ? thoughts.get(stepKey)
    : {
        texts: thinking.trim() ? [thinking] : [],
        isRunning: running,
        isNewest: running,
      };

  // Follow the preference until the reader opens or closes the reasoning.
  const [manualOpen, setManualOpen] = useState<boolean>();
  const isOpen = manualOpen ?? !collapseThinking;
  const [isExpanded, setExpanded] = useState(false);

  // Type the block as one text, so a thought starts only after the one before it is written. The
  // answer waits for it, so closed reasoning, which nobody sees, is written at once.
  const written = block?.texts.join(THOUGHT_SEPARATOR) ?? "";
  const typed = useTypedText(written, true, useIsNew(), !isOpen);
  const isTyping = typed.length < written.length;
  const texts = useMemo(
    () => typed.split(THOUGHT_SEPARATOR).filter((text) => text.trim()),
    [typed],
  );
  if (!block) {
    return null;
  }

  return (
    <WorkStep
      stepKey={stepKey}
      icon="thinking"
      label={l10n.t("Thinking")}
      state={block.isRunning ? "running" : "neutral"}
    >
      {texts.length > 0 ? (
        <ThinkingDisclosure
          open={isOpen}
          onToggle={(open) => {
            // Who opens reasoning wants to read it, so it opens in full.
            setManualOpen(open);
            setExpanded(open);
          }}
        >
          <ThinkingBody
            texts={texts}
            isFollowing={block.isNewest || isTyping}
            isTyping={block.isRunning || isTyping}
            section="thinking"
            previewLines={thinkingPreviewLines}
            expanded={isExpanded}
            onExpandedChange={setExpanded}
          />
        </ThinkingDisclosure>
      ) : (
        <span className="omp-thinking omp-thinking-label">{l10n.t("Thinking")}</span>
      )}
    </WorkStep>
  );
}

/**
 * Renders one of the agent's replies: its prose answer, the reasoning
 * it did along the way, the tool calls it made and what those tools
 * returned. A streaming reply grows in place as the agent works.
 *
 * @param rowKey the row's mounted key, which names its thoughts in the turn's layout
 * @param message the assistant message to render
 * @param toolResults tool results correlated by toolCallId
 * @param toolApprovals pending approval controls keyed by call id
 * @param collapseThinking whether collapsed reasoning is hidden
 * @param subagents workers attached to tool calls
 * @param activeTools tool executions in the current turn, keyed by call id
 * @param isTurnActive whether this message belongs to the active user turn
 * @param isStreaming whether this message is currently receiving content
 * @param turnUsage what the run this reply ends took, absent on other replies
 * @param onOpenFile opens a file reference in the editor
 * @param onOpenToolOutput opens a tool input or output snapshot in the editor
 * @param catalog names the models of Task workers
 * @returns the rendered assistant message
 */
export function AssistantMessage({
  rowKey,
  message,
  toolResults,
  toolApprovals,
  collapseThinking,
  subagents = [],
  activeTools,
  isTurnActive = false,
  isStreaming = false,
  turnUsage,
  onOpenFile,
  onOpenToolOutput,
  catalog,
}: {
  rowKey: string;
  message: Extract<WireMessage, { role: "assistant" }>;
  toolResults: ReadonlyMap<string, ToolResultMessage>;
  toolApprovals?: ReadonlyMap<string, ReactNode>;
  collapseThinking: boolean;
  subagents?: readonly SubagentSnapshot[];
  activeTools?: ReadonlyMap<string, ActiveToolSnapshot>;
  isTurnActive?: boolean;
  isStreaming?: boolean;
  turnUsage?: string;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenToolOutput?: (toolCallId: string, section: "input" | "output") => void;
  catalog?: ModelCatalog;
}): ReactNode {
  // Keep clipboard text stable across unrelated updates and exclude reasoning and tool content.
  const answerText = useMemo(() => {
    const text = contentToText(message.content);

    return text.trim() ? text : "";
  }, [message]);
  const answerTime = useMemo(
    () => (answerText ? formatTime(message.timestamp) : undefined),
    [answerText, message.timestamp],
  );

  // A message without operations renders no row, so the flow can find the last operation by position.
  const hasOperation =
    !!message.errorMessage ||
    message.content.some((part) =>
      part.type === "text"
        ? !!part.text.trim()
        : part.type === "thinking" || part.type === "redactedThinking" || part.type === "toolCall",
    );
  if (!hasOperation) {
    return null;
  }

  // Reserve copy controls beside the last prose while streaming so completion does not shift later rows.
  const lastTextIndex = answerText
    ? message.content.reduce(
        (last, part, index) => (part.type === "text" && part.text.trim() ? index : last),
        -1,
      )
    : -1;

  return (
    <div
      className="omp-message-row"
      data-role="assistant"
      onClick={(event) => handleMarkdownLink(event, onOpenFile)}
    >
      {message.content.map((part, index) => {
        const key = `${index}-${part.type}`;
        // Only the final part of a streaming reply is still growing.
        const running = isStreaming && index === message.content.length - 1;
        if (part.type === "text") {
          return part.text.trim() ? (
            <AnswerPart
              key={key}
              text={part.text}
              running={running}
              showActions={index === lastTextIndex}
              isStreaming={isStreaming}
              answerText={answerText}
              answerTime={answerTime}
              timestamp={message.timestamp}
              turnUsage={turnUsage}
            />
          ) : null;
        }
        if (part.type === "thinking") {
          return (
            <ThinkingPart
              key={key}
              stepKey={thoughtKey(rowKey, index)}
              thinking={part.thinking}
              running={running}
              collapseThinking={collapseThinking}
            />
          );
        }
        if (part.type === "redactedThinking") {
          return (
            <WorkStep
              key={key}
              stepKey={thoughtKey(rowKey, index)}
              icon="thinking"
              label={l10n.t("Thinking redacted")}
              state="neutral"
            >
              <span className="omp-operation-status">{l10n.t("Thinking redacted")}</span>
            </WorkStep>
          );
        }
        if (part.type === "toolCall") {
          const result = toolResults.get(part.id);
          const active = activeTools?.get(part.id);

          return (
            <ToolCard
              key={part.id}
              toolCallId={part.id}
              name={part.name}
              args={part.arguments}
              partialResult={active?.partialResult}
              executionState={
                !isTurnActive || message.stopReason === "aborted" || message.stopReason === "error"
                  ? "interrupted"
                  : active
                    ? "running"
                    : "pending"
              }
              result={result}
              subagents={subagents}
              isError={result?.isError}
              approval={toolApprovals?.get(part.id)}
              onOpenFile={onOpenFile}
              onOpenToolOutput={onOpenToolOutput}
              catalog={catalog}
            />
          );
        }

        return null;
      })}
      {message.errorMessage ? (
        message.errorMessage === STEER_TAKEOVER_LABEL ? (
          <div className="omp-steering-note omp-operation" data-omp-card-state="neutral">
            <OperationIcon icon="debug-step-over" label={l10n.t("Steering")} />
            {l10n.t("Steering...")}
          </div>
        ) : (
          <div className="omp-error-fg omp-operation" data-omp-card-state="error">
            <OperationIcon icon="error" label={l10n.t("Assistant: Failed")} />
            {message.errorMessage}
          </div>
        )
      ) : null}
    </div>
  );
}
