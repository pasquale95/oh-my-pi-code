// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { memo, useMemo, type ReactNode } from "react";
import type { SubagentSnapshot } from "../../../protocol/host-state";
import { isRecord } from "../../../protocol/json";
import { parseTodoPhases } from "../../../protocol/todo";
import { AskRecap } from "../../ask/AskRecap/AskRecap";
import { Icon } from "../../components/Icon/Icon";
import type { ModelCatalog } from "../../composer/hooks/use-model-name";
import { EditCard } from "../EditCard/EditCard";
import { StepDetails } from "../StepDetails/StepDetails";
import { TaskCard } from "../TaskCard/TaskCard";
import { TodoCard } from "../TodoCard/TodoCard";
import { ToolIOCard } from "../ToolIOCard/ToolIOCard";
import { WaitCard } from "../WaitCard/WaitCard";
import { WorkStep } from "../WorkStep/WorkStep";
import { isJobRunning, waitedJobs } from "../helpers/background-jobs";
import {
  isAwaitingApproval,
  isToolCallDenied,
  toolCardState,
  toolCardStatus,
} from "../helpers/tool-card-state";
import { toolIcon } from "../helpers/tool-icons";
import { toolIntent, toolPresentation } from "../helpers/tool-presentation";
import { toText } from "../helpers/tool-text";

/**
 * Renders one step of the agent's work: the tool it ran, the input it
 * was given and the output it produced — a file it read, a command it
 * ran, a todo list it keeps. While the tool runs the card shows live
 * partial output; when the agent needs your permission first, the
 * approval question appears inside the card.
 *
 * @param toolCallId the call's identity and parent key for linked workers
 * @param name the tool's name as invoked
 * @param args the tool's input arguments
 * @param partialResult partial output streamed so far, while running
 * @param result the tool's final result, or undefined while still running
 * @param isError whether the result represents an error
 * @param attention whether to flag the card as needing attention
 * @param approval the pending approval controls rendered inside the card
 * @param subagents workers attached to this tool call
 * @param executionState authoritative activity for a call without a result
 * @param onOpenFile opens an edited file in the editor
 * @param onOpenToolOutput opens the tool input or output snapshot in the editor
 * @param catalog names the models of Task workers
 * @returns the timeline operation with its tool presentation and approval controls
 */
export const ToolCard = memo(function ToolCard({
  toolCallId,
  name,
  args,
  partialResult,
  result,
  isError,
  attention,
  approval,
  subagents = [],
  executionState = "running",
  onOpenFile,
  onOpenToolOutput,
  catalog,
}: {
  toolCallId: string;
  name: string;
  args: unknown;
  partialResult?: unknown;
  result?: unknown;
  isError?: boolean;
  attention?: boolean;
  approval?: ReactNode;
  subagents?: readonly SubagentSnapshot[];
  executionState?: "running" | "pending" | "interrupted";
  onOpenFile?: (path: string, line?: number) => void;
  onOpenToolOutput?: (toolCallId: string, section: "input" | "output") => void;
  catalog?: ModelCatalog;
}): ReactNode {
  // Prepare the shared lifecycle state before choosing a specialized body.
  const awaitingApproval = isAwaitingApproval(approval, result);
  const normalizedResult = useMemo(
    () => (result === undefined ? undefined : toToolResult(result, isError)),
    [result, isError],
  );
  const taskSubagents =
    name === "task" ? subagents.filter((subagent) => subagent.parentToolCallId === toolCallId) : [];
  const callState = toolCardState(
    name,
    result,
    isError,
    attention,
    awaitingApproval,
    taskSubagents,
    executionState,
  );

  // A wait goes by its only job, whose failure it also shows.
  const jobs = name === "wait" ? waitedJobs(result ?? partialResult) : [];
  const onlyJob = jobs.length === 1 ? jobs[0] : undefined;
  const state = callState === "success" && onlyJob?.status === "failed" ? "error" : callState;
  const status = toolCardStatus(state, name);
  const presentation = toolPresentation(name, args, isError);
  const displayName = onlyJob?.name ?? presentation.displayName;
  const intent = toolIntent(args, name);
  const todoPhases =
    name === "todo" && !isError && isRecord(result) ? parseTodoPhases(result.details) : undefined;
  const denied = isToolCallDenied(normalizedResult?.content, normalizedResult?.isError, name);

  // Dispatch the one specialized body while keeping the lifecycle shell shared.
  let body: ReactNode = null;
  switch (name) {
    case "ask":
      if (result === undefined) {
        body = (
          <div className="omp-operation-heading">
            <span>{l10n.t("Questions")}</span>
            <span className="omp-operation-status">{status}</span>
          </div>
        );
      } else {
        body = <AskRecap args={args} result={result} isError={isError} />;
      }
      break;
    case "todo":
      if (awaitingApproval) {
        break;
      }
      if (todoPhases !== undefined) {
        body = <TodoCard phases={todoPhases} />;
        break;
      }

      body = (
        <div className="omp-todo-snapshot">
          <StepDetails
            defaultOpen={!isError}
            summary={
              <>
                <span className="omp-tool-name">Todo</span>
                <span className="omp-tool-intent">{intent}</span>
                <span className="omp-operation-status">{status}</span>
                <span className="omp-thinking-chev" aria-hidden />
              </>
            }
          >
            {result !== undefined ? (
              <pre className="omp-tool-io omp-todo-message">
                {toText(normalizedResult?.content) || l10n.t("No Todo checklist was returned.")}
              </pre>
            ) : null}
          </StepDetails>
        </div>
      );
      break;
    case "task":
      if (!awaitingApproval) {
        body = (
          <>
            <TaskCard args={args} subagents={taskSubagents} status={state} catalog={catalog} />
            {isError ? (
              <pre className="omp-tool-io omp-todo-message">
                {toText(normalizedResult?.content)}
              </pre>
            ) : null}
          </>
        );
      }
      break;
    case "edit":
    case "apply_patch":
      body = (
        <EditCard
          args={args}
          result={normalizedResult ?? partialResult}
          message={toText(normalizedResult?.content) ?? ""}
          isSettled={result !== undefined}
          isError={isError === true}
          hidden={awaitingApproval}
          onOpenFile={onOpenFile}
        />
      );
      break;
    default: {
      let toolIoIntent: ReactNode = intent;
      if (presentation.skillName !== undefined) {
        toolIoIntent = <span className="omp-tool-skill-name">{presentation.skillName}</span>;
      } else if (name === "wait") {
        toolIoIntent = state === "running" ? l10n.t("Waiting for background work…") : status;
        if (jobs.length > 1) {
          body = <WaitCard title={displayName} status={status} jobs={jobs} />;
          break;
        }
      }

      // Output of a command in the background keeps arriving, like that of a running one.
      const isLiveJob = state === "running" && isJobRunning(result);
      // A result without its call has no arguments, so it offers no input to open.
      const onOpenInput =
        onOpenToolOutput === undefined || args === undefined
          ? undefined
          : () => onOpenToolOutput(toolCallId, "input");
      const onOpenOutput =
        onOpenToolOutput === undefined ? undefined : () => onOpenToolOutput(toolCallId, "output");
      body = (
        <ToolIOCard
          name={name}
          args={args}
          result={isLiveJob ? undefined : normalizedResult}
          partialResult={isLiveJob ? normalizedResult : partialResult}
          running={
            isLiveJob || (result === undefined && executionState === "running" && !awaitingApproval)
          }
          hidden={awaitingApproval}
          displayName={displayName}
          defaultOpen={presentation.defaultOpen}
          markdownOutput={presentation.markdownOutput}
          intent={toolIoIntent}
          onOpenInput={onOpenInput}
          onOpenOutput={onOpenOutput}
        />
      );
    }
  }

  return (
    <WorkStep
      stepKey={toolCallId}
      icon={toolIcon(name, args)}
      label={l10n.t("{0}: {1}", displayName, status)}
      state={state}
      toolName={name}
    >
      {body}
      {awaitingApproval ? (
        <div className="omp-tool-approval-header">
          <Icon name="shield" />
          <span>{presentation.displayName}</span>
          <span className="omp-tool-approval-status" role="status">
            {l10n.t("Awaiting approval")}
          </span>
        </div>
      ) : null}
      {approval}
      {denied ? (
        <div className="omp-tool-approval-status" role="status">
          {l10n.t("Denied — not executed")}
        </div>
      ) : null}
    </WorkStep>
  );
});

/**
 * Shapes a wire tool result into the `ToolResult` the vendored views read.
 * Their helpers iterate `result.content` and read `result.isError` /
 * `result.details` directly, so a bare string or a bare content array makes
 * the expanded body throw — which unmounts the element's inner React root
 * and leaves the card blank.
 *
 * @param result the wire result content: a string, content parts, or a full ToolResult
 * @param isError whether the call errored
 * @returns a ToolResult-shaped object with a content array
 */
function toToolResult(result: unknown, isError: boolean | undefined) {
  if (typeof result === "string") {
    return { content: [{ type: "text", text: result }], isError: isError === true };
  }
  if (Array.isArray(result)) {
    return { content: result, isError: isError === true };
  }
  if (typeof result === "object" && result !== null) {
    const content = "content" in result && Array.isArray(result.content) ? result.content : [];

    return { ...result, content, isError: isError === true };
  }

  return { content: [], isError: isError === true };
}
