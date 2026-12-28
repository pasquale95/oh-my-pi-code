// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { memo, type ReactNode } from "react";
import type { ActiveToolSnapshot, SubagentSnapshot } from "../../../protocol/host-state";
import type { ToolResultMessage, WireMessage } from "../../../protocol/omp";
import type { ModelCatalog } from "../../composer/hooks/use-model-name";
import type { HostStore } from "../../state/store";
import { AssistantMessage } from "../AssistantMessage/AssistantMessage";
import { DeveloperMessage } from "../DeveloperMessage/DeveloperMessage";
import { handleMarkdownLink } from "../helpers/markdown-link";
import { ToolCard } from "../ToolCard/ToolCard";
import { UserMessage } from "../UserMessage/UserMessage";

/**
 * Decides which bubble shape a timeline entry gets: your prompt, the
 * agent's reply, a developer notice, or a tool result left standing
 * alone. The row is the transcript's unit of "one thing said or done".
 *
 * @param rowKey the row's mounted key, which names its thoughts in the turn's layout
 * @param message the message to render
 * @param toolResults tool results correlated by toolCallId
 * @param toolApprovals pending approval controls keyed by call id
 * @param subagents workers attached to tool calls
 * @param collapseThinking whether collapsed reasoning is hidden
 * @param activeTools tool executions in the current turn, keyed by call id
 * @param isTurnActive whether this message belongs to the active user turn
 * @param isStreaming whether this message is currently receiving content
 * @param timestamp the entry's ISO timestamp, when the caller has one —
 * streaming messages do not, and the meta row simply omits the time
 * @param turnUsage what the run this reply ends took, absent on other messages
 * @param onOpenFile opens a file reference in the editor
 * @param onOpenToolOutput opens a tool input or output snapshot in the editor
 * @param catalog names the models of Task workers
 * @param onBranch starts a new session from a persisted user message
 * @param branchDisabled whether branching is unavailable right now
 * @param fileIconsRevision invalidates cached file icons after their manifest loads
 * @param sender the agent that wrote a user-side message, absent when the user wrote it
 * @param store host connection that confirms user file references
 * @returns the rendered message row
 */
export const MessageRow = memo(function MessageRow({
  rowKey = "",
  message,
  toolResults,
  toolApprovals,
  collapseThinking,
  subagents = [],
  activeTools,
  isTurnActive = false,
  isStreaming = false,
  timestamp,
  turnUsage,
  onOpenFile,
  onOpenToolOutput,
  catalog,
  onBranch,
  branchDisabled,
  sender,
  store,
}: {
  rowKey?: string;
  message: WireMessage;
  toolResults: ReadonlyMap<string, ToolResultMessage>;
  toolApprovals?: ReadonlyMap<string, ReactNode>;
  collapseThinking: boolean;
  subagents?: readonly SubagentSnapshot[];
  activeTools?: ReadonlyMap<string, ActiveToolSnapshot>;
  isTurnActive?: boolean;
  isStreaming?: boolean;
  timestamp?: string;
  turnUsage?: string;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenToolOutput?: (toolCallId: string, section: "input" | "output") => void;
  catalog?: ModelCatalog;
  onBranch?: () => void;
  branchDisabled?: boolean;
  fileIconsRevision?: number;
  sender?: string;
  store?: HostStore;
}): ReactNode {
  switch (message.role) {
    case "user":
      return (
        <UserMessage
          message={message}
          timestamp={timestamp}
          onOpenFile={onOpenFile}
          onBranch={onBranch}
          branchDisabled={branchDisabled}
          sender={sender}
          store={store}
        />
      );
    case "developer":
      return <DeveloperMessage message={message} onOpenFile={onOpenFile} />;
    case "assistant":
      return (
        <AssistantMessage
          rowKey={rowKey}
          message={message}
          toolResults={toolResults}
          toolApprovals={toolApprovals}
          collapseThinking={collapseThinking}
          subagents={subagents}
          activeTools={activeTools}
          isTurnActive={isTurnActive}
          isStreaming={isStreaming}
          turnUsage={turnUsage}
          onOpenFile={onOpenFile}
          onOpenToolOutput={onOpenToolOutput}
          catalog={catalog}
        />
      );
    case "toolResult":
      // Rendered inline as part of the assistant message's ToolCard via
      // toolResults — a standalone toolResult entry (no preceding
      // assistant toolCall in view, e.g. after a page boundary) still
      // needs *something* on screen rather than vanishing silently.
      return (
        <div
          className="omp-message-row"
          data-role="toolResult"
          onClick={(event) => handleMarkdownLink(event, onOpenFile)}
        >
          <ToolCard
            toolCallId={message.toolCallId}
            name={message.toolName}
            args={undefined}
            result={message}
            isError={message.isError}
            subagents={subagents}
            approval={toolApprovals?.get(message.toolCallId)}
            onOpenFile={onOpenFile}
            onOpenToolOutput={onOpenToolOutput}
            catalog={catalog}
          />
        </div>
      );
  }
});
