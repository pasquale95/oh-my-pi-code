// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type {
  RpcBtwDeltaFrame,
  RpcBtwRecordFrame,
  RpcDeltaMessageUpdateFrame,
  RpcDictationFrame,
} from "@oh-my-pi/pi-coding-agent/modes/rpc/rpc-types";
import type { RpcServerFrame } from "@oh-my-pi/pi-coding-agent/modes/rpc/wire/rpc-wire.generated";
export type {
  /**
   * Where omp prepares and runs auto-compaction, in percent of the context window.
   */
  CompactionBoundaries,
  /**
   * A role a model holds, such as `default` or `slow`, with its display tag.
   */
  ModelPickerRole,
} from "@oh-my-pi/pi-coding-agent/modes/rpc/wire/rpc-wire.generated";
export type {
  /**
   * What fills the context window: its size, the used tokens and their split over the categories.
   */
  ContextCategoryBreakdown,
  /**
   * How many tokens one category, such as the system prompt, takes of the context window.
   */
  ContextCategoryUsage,
} from "@oh-my-pi/pi-coding-agent/session/context-view-model";
export type { AdvisorNote } from "@oh-my-pi/pi-coding-agent/session/transcript/messages";
export type {
  /**
   * One renderable unit of a parsed HTML form: text, list, table, code, image or field.
   */
  FormBlock,
  /**
   * One control of a parsed HTML form: a choice group, a select or a text field.
   */
  FormField,
} from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";

// Types come from the pinned npm package — never hand-vendored.
export type {
  /**
   * One side-question topic (`/btw`): the opening turn plus its follow-ups.
   */
  RpcBtwHistoryRecord as BtwTopic,
  /**
   * One slash command omp exposes.
   */
  RpcAvailableSlashCommand,
  /**
   * Command frame the extension writes to omp's stdin.
   */
  RpcCommand,
  /**
   * A projected message update that carries only the newest assistant event.
   */
  RpcDeltaMessageUpdateFrame,
  /**
   * The host's answer to an RpcExtensionUIRequest.
   */
  RpcExtensionUIResponse,
  /**
   * Definition of a tool the host exposes to the agent.
   */
  RpcHostToolDefinition,
  /**
   * Host → omp completion of a tool call.
   */
  RpcHostToolResult,
  /**
   * Request from omp for the host to satisfy a URI read/write.
   */
  RpcHostUriRequest,
  /**
   * Host → omp completion of a URI request.
   */
  RpcHostUriResult,
  /**
   * Definition of a URI scheme the host serves (here: vscode://).
   */
  RpcHostUriSchemeDefinition,
  /**
   * omp's success/failure response to a command, on stdout.
   */
  RpcResponse,
  /**
   * omp's view of session state — model, streaming flags, modes, usage.
   */
  RpcSessionState,
} from "@oh-my-pi/pi-coding-agent/modes/rpc/rpc-types";
export type {
  /**
   * One question and its answer within a side-question topic.
   */
  BtwHistoryTurn as BtwTurn,
} from "@oh-my-pi/pi-coding-agent/session/btw-history";
export type {
  /**
   * Content blocks inside an AssistantMessage — text, thinking, or tool call.
   */
  AssistantContent,
  /**
   * The model's reply, with model id and usage.
   */
  AssistantMessage,
  /**
   * A base64-encoded image content block.
   */
  ImageContent,
  /**
   * Session entry wrapping a single WireMessage.
   */
  MessageEntry,
  /**
   * One record in omp's session log — message, compaction, or custom.
   */
  SessionEntry,
  /**
   * Why the model stopped generating.
   */
  StopReason,
  /**
   * A plain-text content block.
   */
  TextContent,
  /**
   * A tool's result, correlated by toolCallId.
   */
  ToolResultMessage,
  /**
   * A message with the user role.
   */
  UserMessage,
  /**
   * One chat message: user, developer, assistant, or tool result.
   */
  WireMessage,
  /**
   * Token usage counters for one assistant turn.
   */
  WireUsage,
} from "@oh-my-pi/pi-wire";

import type { AssistantMessage } from "@oh-my-pi/pi-wire";

/**
 * A reply with the moment omp finished it, which the shared wire type leaves out.
 */
export interface CompletedAssistantMessage extends AssistantMessage {
  // Epoch milliseconds; absent while the reply streams and in sessions saved before omp stamped it.
  completedAt?: number;
}

/**
 * Our own structural Disposable. `vscode.Disposable` is structurally
 * compatible with it, so `context.subscriptions.push(x)` still accepts our
 * objects — but ports/, rpc/ and session/ can name the type without
 * importing `vscode`, which they are forbidden from doing.
 */
export interface Disposable {
  /**
   * Releases the resource or subscription.
   */
  dispose(): void;
}

/**
 * One decoded JSONL frame straight off the wire: a plain JSON object whose
 * `type` has not been narrowed yet. Everything below the router speaks this;
 * above it, frames are refined into RpcResponse and the declared frame types.
 */
export type RawFrame = Record<string, unknown>;

/**
 * Message envelopes retain the upstream discriminators and metadata. Their
 * payloads remain opaque until the transcript adapter validates their roles
 * and converts displayable messages into the host's transcript shape.
 */
type MessageLifecycleEvent = {
  [T in "message_start" | "message_update" | "message_end"]: Omit<
    Extract<RpcServerFrame, { type: T }>,
    "message" | "assistantMessageEvent"
  > & { message: unknown } & (T extends "message_update"
      ? { assistantMessageEvent: unknown }
      : unknown);
}["message_start" | "message_update" | "message_end"];

/**
 * Turn routing needs only boundary flags and prompt-result correlation, not the
 * CLI's complete run summaries or provider metadata.
 */
type TurnBoundaryEvent =
  | Pick<Extract<RpcServerFrame, { type: "agent_end" }>, "type" | "isTerminal" | "yielded">
  | (Pick<Extract<RpcServerFrame, { type: "prompt_result" }>, "type" | "id"> & {
      // Legacy and malformed frames may omit the field, so validation accepts absence.
      agentInvoked?: Extract<RpcServerFrame, { type: "prompt_result" }>["agentInvoked"];
    });

/**
 * Worker payloads are interpreted by the subagent registry, which validates
 * live progress and restored history through the same adapter.
 */
type SubagentEvent = {
  [T in "subagent_lifecycle" | "subagent_progress" | "subagent_event"]: Omit<
    Extract<RpcServerFrame, { type: T }>,
    "payload"
  > & { payload: unknown };
}["subagent_lifecycle" | "subagent_progress" | "subagent_event"];
/**
 * Validated server events delivered to session owners. Transport responses
 * and readiness stay in RPC; unknown frames never enter this union.
 */
export type OmpEvent =
  | Extract<
      RpcServerFrame,
      | {
          type:
            | "agent_start"
            | "auto_compaction_start"
            | "auto_compaction_end"
            | "manual_compaction_start"
            | "manual_compaction_end"
            | "session_info_update"
            | "available_commands_update"
            | "tool_execution_start"
            | "tool_execution_update"
            | "tool_execution_end"
            | "host_tool_call"
            | "host_uri_request"
            | "host_tool_cancel"
            | "host_uri_cancel"
            | "rpc_frame_error"
            | "command_output"
            | "config_update"
            | "model_changed"
            | "queue_update"
            | "todo_updated"
            | "loop_updated"
            | "goal_updated"
            | "paused_changed"
            | "session_settled"
            | "advisor_catchup_start"
            | "advisor_catchup_end";
        }
      | {
          type: "extension_ui_request";
          method:
            | "select"
            | "confirm"
            | "input"
            | "editor"
            | "form"
            | "cancel"
            | "notify"
            | "setStatus"
            | "setWidget";
        }
    >
  | MessageLifecycleEvent
  | RpcDeltaMessageUpdateFrame
  | TurnBoundaryEvent
  | SubagentEvent
  | Pick<Extract<RpcServerFrame, { type: "extension_error" }>, "type" | "error">
  | Pick<Extract<RpcServerFrame, { type: "notice" }>, "type" | "level" | "message" | "source">
  | RpcBtwDeltaFrame
  | RpcBtwRecordFrame
  | RpcDictationFrame;
