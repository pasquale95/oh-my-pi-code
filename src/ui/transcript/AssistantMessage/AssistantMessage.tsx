// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useContext, useMemo, type ReactNode } from "react";
import type { ActiveToolSnapshot, SubagentSnapshot } from "../../../protocol/host-state";
import { STEER_TAKEOVER_LABEL } from "../../../protocol/host-state";
import type { ToolResultMessage, WireMessage } from "../../../protocol/omp";
import { Icon } from "../../components/Icon/Icon";
import type { ModelCatalog } from "../../composer/hooks/use-model-name";
import { contentToText } from "../helpers/content-to-text";
import { handleMarkdownLink } from "../helpers/markdown-link";
import { copyText, formatTime } from "../helpers/message-meta";
import { TranscriptPreferencesContext } from "../helpers/transcript-preferences";
import { MarkdownBlock } from "../MarkdownBlock/MarkdownBlock";
import { ThinkingBody } from "../ThinkingBody/ThinkingBody";
import { ThinkingDisclosure } from "../ThinkingDisclosure/ThinkingDisclosure";
import { ToolCard } from "../ToolCard/ToolCard";

/**
 * Renders a prose part of a reply, with copy and time actions beside the last one.
 *
 * @param text the markdown prose of this part
 * @param running whether this part is still receiving content
 * @param showActions whether this is the last prose part, which carries the actions
 * @param isStreaming whether the whole message is still streaming
 * @param answerText the reply's full prose, copied by the copy action
 * @param answerTime the formatted start time, absent for a reply without prose
 * @param timestamp the message start time in epoch milliseconds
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
}: {
  text: string;
  running: boolean;
  showActions: boolean;
  isStreaming: boolean;
  answerText: string;
  answerTime?: string;
  timestamp: number;
}): ReactNode {
  return (
    <div
      className="omp-message-body omp-operation"
      data-omp-card-state={running ? "running" : "neutral"}
    >
      <span className="omp-operation-dot" role="img" aria-label={l10n.t("Assistant response")} />
      <MarkdownBlock text={text} />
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

/**
 * Renders a reasoning part of a reply as a disclosure, or a bare label while it is empty.
 *
 * @param thinking the reasoning text
 * @param running whether this part is still receiving content
 * @param collapseThinking whether collapsed reasoning is hidden
 * @returns the rendered reasoning part
 */
function ThinkingPart({
  thinking,
  running,
  collapseThinking,
}: {
  thinking: string;
  running: boolean;
  collapseThinking: boolean;
}): ReactNode {
  const { thinkingPreviewLines } = useContext(TranscriptPreferencesContext);

  return (
    <div
      className="omp-operation"
      data-omp-card-state={running ? "running" : "neutral"}
      data-operation="thinking"
    >
      <span className="omp-operation-dot" role="img" aria-label={l10n.t("Thinking")} />
      {thinking.trim() ? (
        <ThinkingDisclosure collapseThinking={collapseThinking}>
          <ThinkingBody
            text={thinking}
            running={running}
            section="thinking"
            previewLines={thinkingPreviewLines}
          />
        </ThinkingDisclosure>
      ) : (
        <span className="omp-thinking omp-thinking-label">{l10n.t("Thinking")}</span>
      )}
    </div>
  );
}

/**
 * Renders one of the agent's replies: its prose answer, the reasoning
 * it did along the way, the tool calls it made and what those tools
 * returned. A streaming reply grows in place as the agent works.
 *
 * @param message the assistant message to render
 * @param toolResults tool results correlated by toolCallId
 * @param toolApprovals pending approval controls keyed by call id
 * @param collapseThinking whether collapsed reasoning is hidden
 * @param subagents workers attached to tool calls
 * @param activeTools tool executions in the current turn, keyed by call id
 * @param isTurnActive whether this message belongs to the active user turn
 * @param isStreaming whether this message is currently receiving content
 * @param onOpenFile opens a file reference in the editor
 * @param onOpenToolOutput opens a tool input or output snapshot in the editor
 * @param catalog names the models of Task workers
 * @returns the rendered assistant message
 */
export function AssistantMessage({
  message,
  toolResults,
  toolApprovals,
  collapseThinking,
  subagents = [],
  activeTools,
  isTurnActive = false,
  isStreaming = false,
  onOpenFile,
  onOpenToolOutput,
  catalog,
}: {
  message: Extract<WireMessage, { role: "assistant" }>;
  toolResults: ReadonlyMap<string, ToolResultMessage>;
  toolApprovals?: ReadonlyMap<string, ReactNode>;
  collapseThinking: boolean;
  subagents?: readonly SubagentSnapshot[];
  activeTools?: ReadonlyMap<string, ActiveToolSnapshot>;
  isTurnActive?: boolean;
  isStreaming?: boolean;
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

  // A message without operations renders no row, so the rail can find the last operation by position.
  const hasOperation =
    !!message.errorMessage ||
    message.content.some((part) =>
      part.type === "text"
        ? !!part.text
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
          return part.text ? (
            <AnswerPart
              key={key}
              text={part.text}
              running={running}
              showActions={index === lastTextIndex}
              isStreaming={isStreaming}
              answerText={answerText}
              answerTime={answerTime}
              timestamp={message.timestamp}
            />
          ) : null;
        }
        if (part.type === "thinking") {
          return (
            <ThinkingPart
              key={key}
              thinking={part.thinking}
              running={running}
              collapseThinking={collapseThinking}
            />
          );
        }
        if (part.type === "redactedThinking") {
          return (
            <div key={key} className="omp-operation" data-omp-card-state="neutral">
              <span
                className="omp-operation-dot"
                role="img"
                aria-label={l10n.t("Thinking redacted")}
              />
              <span className="omp-operation-status">{l10n.t("Thinking redacted")}</span>
            </div>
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
            <span className="omp-operation-dot" role="img" aria-label={l10n.t("Steering")} />
            <Icon name="debug-step-over" /> {l10n.t("Steering...")}
          </div>
        ) : (
          <div className="omp-error-fg omp-operation" data-omp-card-state="error">
            <span
              className="omp-operation-dot"
              role="img"
              aria-label={l10n.t("Assistant: Failed")}
            />
            {message.errorMessage}
          </div>
        )
      ) : null}
    </div>
  );
}
