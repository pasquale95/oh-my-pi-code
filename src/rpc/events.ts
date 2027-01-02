// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { RpcServerFrame } from "@oh-my-pi/pi-coding-agent/modes/rpc/wire/rpc-wire.generated";
import type { LoggerPort } from "../ports/platform";
import { isRecord } from "../protocol/json";
import type { BtwTopic, OmpEvent, RawFrame } from "../protocol/omp";
import { parseTodoPhases } from "../protocol/todo";

/** Decides whether a frame's consumed fields are safe to dispatch. */
type Validator = (frame: RawFrame) => boolean;

// Turn statuses omp writes for a side question.
const BTW_STATUSES = ["running", "complete", "cancelled", "error", "interrupted"];

/**
 * Checks the state of a loop that is on.
 *
 * @param loop the loop carried by the frame
 * @returns true when its state, limit and condition are safe to show
 */
function isLoopState(loop: unknown): boolean {
  if (!isRecord(loop) || !["waiting", "running", "paused"].includes(loop.state as string)) {
    return false;
  }

  // The limit is a count or a deadline, and both it and the condition can be absent.
  const { limit, condition } = loop;
  const isLimitValid =
    limit === undefined ||
    (isRecord(limit) &&
      ((limit.kind === "iterations" &&
        typeof limit.initial === "number" &&
        typeof limit.remaining === "number") ||
        (limit.kind === "duration" &&
          typeof limit.durationMs === "number" &&
          typeof limit.deadlineMs === "number")));

  return (
    isLimitValid &&
    (condition === undefined ||
      (isRecord(condition) &&
        typeof condition.command === "string" &&
        typeof condition.until === "boolean"))
  );
}

/**
 * Checks the goal state of a session that has a goal.
 *
 * @param state the goal state carried by the frame
 * @returns true when its goal is safe to show
 */
function isGoalState(state: unknown): boolean {
  if (!isRecord(state) || !isRecord(state.goal)) {
    return false;
  }
  const { id, objective, status, tokenBudget, tokensUsed, timeUsedSeconds } = state.goal;

  return (
    typeof id === "string" &&
    typeof objective === "string" &&
    ["active", "paused", "budget-limited", "complete", "dropped"].includes(status as string) &&
    (tokenBudget === undefined || typeof tokenBudget === "number") &&
    typeof tokensUsed === "number" &&
    typeof timeUsedSeconds === "number"
  );
}

// Protocol names mapped to validators, checked against upstream types; null
// marks events the extension does not use, whose payloads stay opaque.
const EVENT_HANDLING = {
  // Agent run begins, optionally resuming interrupted tool calls.
  agent_start: (frame) =>
    frame.resumedToolCallIds === undefined || isStringArray(frame.resumedToolCallIds),
  // Agent run finishes, with terminal and yielded flags.
  agent_end: (frame) =>
    (frame.isTerminal === undefined || typeof frame.isTerminal === "boolean") &&
    (frame.yielded === undefined || typeof frame.yielded === "boolean"),
  // A model turn begins.
  turn_start: null,
  // A model turn ends with its message and tool results.
  turn_end: null,
  // A transcript message begins.
  message_start: isMessageEnvelope,
  // A transcript message changes, as a snapshot or a streaming increment.
  message_update: isMessageUpdate,
  // A transcript message is complete.
  message_end: isMessageEnvelope,
  // A tool call starts running.
  tool_execution_start: isToolExecution,
  // A running tool call reports its updated state.
  tool_execution_update: isToolExecution,
  // A running tool call streams raw output.
  tool_stream_update: null,
  // A tool call finishes.
  tool_execution_end: isToolExecution,
  // Automatic context compaction begins.
  auto_compaction_start: () => true,
  // Automatic context compaction ends, aborted or with a result.
  auto_compaction_end: (frame) =>
    typeof frame.aborted === "boolean" &&
    typeof frame.willRetry === "boolean" &&
    (frame.result === undefined || isRecord(frame.result)),
  // User-requested context compaction begins, whichever command started it.
  manual_compaction_start: () => true,
  // User-requested context compaction ends, aborted, skipped or with a result.
  manual_compaction_end: (frame) =>
    typeof frame.aborted === "boolean" && (frame.result === undefined || isRecord(frame.result)),
  // The CLI starts retrying a failed request.
  auto_retry_start: null,
  // The CLI stops retrying a failed request.
  auto_retry_end: null,
  // Prompt cache warming begins.
  cache_warming_start: null,
  // Prompt cache warming ends.
  cache_warming_end: null,
  // The CLI switched to a fallback model while retrying.
  retry_fallback_applied: null,
  // The fallback model completed the retried request.
  retry_fallback_succeeded: null,
  // The active model changed, or a model discovered late gave an advisor its model.
  model_changed: () => true,
  // The set of configuration warnings changed.
  config_warnings_changed: null,
  // The advisor's accumulated cost changed.
  advisor_cost_changed: null,
  // The advisor handed control back.
  advisor_yielded: null,
  // An advisor started or stopped reviewing.
  advisor_reviewing_changed: null,
  // The agent pauses at a turn boundary until the named advisors finish their review.
  advisor_catchup_start: (frame) => isStringArray(frame.advisors),
  // The advisor review pause ended.
  advisor_catchup_end: () => true,
  // A stream rule (TTSR) fired during generation.
  ttsr_triggered: null,
  // The CLI reminds the agent about open todos.
  todo_reminder: null,
  // The CLI cleared completed todos automatically.
  todo_auto_clear: null,
  // A message arrived from another agent over IRC.
  irc_message: null,
  // The CLI shows a notice to the user, such as a failed compaction.
  notice: (frame) =>
    typeof frame.message === "string" &&
    optionalString(frame.source) &&
    (frame.level === "info" || frame.level === "warning" || frame.level === "error"),
  // The thinking level changed.
  thinking_level_changed: null,
  // The session goal changed, or its usage grew; without a goal the state is absent.
  goal_updated: (frame) =>
    frame.state === undefined ? frame.goal === null : isGoalState(frame.state),
  // The /loop state changed, or the loop ended.
  loop_updated: (frame) => frame.loop === null || isLoopState(frame.loop),
  // The user paused the agents, or let them continue.
  paused_changed: (frame) => typeof frame.paused === "boolean",
  // The todo list changed outside the todo tool.
  todo_updated: (frame) => parseTodoPhases(frame) !== undefined,
  // The queue of steering and follow-up messages changed; the subagent view shows a subagent's queue.
  queue_update: (frame) => isStringArray(frame.steering) && isStringArray(frame.followUp),
  // The outcome of a prompt command, correlated by its request id.
  prompt_result: (frame) =>
    optionalString(frame.id) &&
    (frame.agentInvoked === undefined || typeof frame.agentInvoked === "boolean"),
  // The session finished all pending work.
  session_settled: () => true,
  // A CLI extension reported an error.
  extension_error: (frame) => typeof frame.error === "string",
  // The CLI asks for a dialog, shows a notification or updates the UI.
  extension_ui_request: isUiRequest,
  // The slash-command catalog changed.
  available_commands_update: (frame) =>
    Array.isArray(frame.commands) && frame.commands.every(isAvailableCommand),
  // A subagent started or finished.
  subagent_lifecycle: hasPayload,
  // A subagent reported progress.
  subagent_progress: hasPayload,
  // A subagent emitted an agent event of its own.
  subagent_event: (frame) =>
    isRecord(frame.payload) &&
    typeof frame.payload.id === "string" &&
    isRecord(frame.payload.event),
  // The live voice session changed phase.
  live_phase: null,
  // The live voice session reports audio levels.
  live_levels: null,
  // The live voice session reports transcribed speech.
  live_transcript: null,
  // The live voice session ended.
  live_end: null,
  // Dictation changed state.
  dictation_state: (frame) =>
    typeof frame.captureId === "string" &&
    (frame.state === "starting" || frame.state === "recording" || frame.state === "transcribing"),
  // Dictation produced transcribed text.
  dictation_transcript: (frame) =>
    typeof frame.captureId === "string" && typeof frame.text === "string",
  // Microphone loudness while dictation records.
  dictation_levels: (frame) =>
    typeof frame.captureId === "string" &&
    typeof frame.level === "number" &&
    Number.isFinite(frame.level),
  // Dictation ended.
  dictation_end: (frame) =>
    typeof frame.captureId === "string" &&
    typeof frame.text === "string" &&
    optionalString(frame.error),
  // A side-question answer streams a text increment.
  btw_delta: (frame) => typeof frame.recordId === "string" && typeof frame.delta === "string",
  // A side-question exchange was recorded.
  btw_record: (frame) => isBtwRecord(frame.record),
  // A slash command produced text output.
  command_output: (frame) => typeof frame.text === "string",
  // The session identity or title changed.
  session_info_update: (frame) =>
    typeof frame.sessionId === "string" && optionalString(frame.title),
  // A CLI setting changed, such as the model after /modelpreset switch.
  config_update: () => true,
  // The CLI could not process a frame the extension sent.
  rpc_frame_error: (frame) => typeof frame.error === "string" && optionalString(frame.originalType),
  // The CLI asks the editor to run a tool and expects one answer.
  host_tool_call: (frame) =>
    typeof frame.id === "string" &&
    typeof frame.toolCallId === "string" &&
    typeof frame.toolName === "string" &&
    isRecord(frame.arguments),
  // The CLI cancels a pending editor tool call.
  host_tool_cancel: isCancellation,
  // The CLI asks the editor to read or write a URI and expects one answer.
  host_uri_request: (frame) =>
    typeof frame.id === "string" &&
    typeof frame.url === "string" &&
    (frame.operation === "read" || frame.operation === "write") &&
    optionalString(frame.content),
  // The CLI cancels a pending URI request.
  host_uri_cancel: isCancellation,
} satisfies Record<Exclude<RpcServerFrame["type"], "ready" | "response">, Validator | null>;

// UI methods checked against upstream request methods: dialogs, cancellation and notifications are handled;
// null entries are presentation-only updates that need no answer.
const UI_METHOD_HANDLING = {
  // Asks the user to pick one of several options.
  select: (frame) =>
    typeof frame.title === "string" &&
    isStringArray(frame.options) &&
    (frame.approval === undefined || typeof frame.approval === "boolean") &&
    optionalString(frame.toolCallId) &&
    optionalString(frame.parentToolCallId) &&
    optionalString(frame.planFilePath) &&
    (frame.optionDetails === undefined ||
      (Array.isArray(frame.optionDetails) &&
        frame.optionDetails.every(
          (detail: unknown) => isRecord(detail) && optionalString(detail.description),
        ))),
  // Asks the user to confirm or decline.
  confirm: (frame) => typeof frame.title === "string" && typeof frame.message === "string",
  // Asks the user for a line of text.
  input: (frame) => typeof frame.title === "string" && optionalString(frame.placeholder),
  // Asks the user to edit a longer text.
  editor: (frame) =>
    typeof frame.title === "string" &&
    optionalString(frame.prefill) &&
    (frame.promptStyle === undefined || typeof frame.promptStyle === "boolean"),
  // The extension never enables native ask dialogs, so such a request is malformed for this host and gets answered cancelled.
  ask: () => false,
  // Asks the user to fill in one HTML form, such as the ask tool's questions.
  form: (frame) => typeof frame.html === "string",
  // Withdraws a dialog that is still open.
  cancel: (frame) => typeof frame.targetId === "string",
  // Shows a notification from a CLI extension.
  notify: (frame) =>
    typeof frame.message === "string" &&
    (frame.notifyType === undefined ||
      frame.notifyType === "info" ||
      frame.notifyType === "warning" ||
      frame.notifyType === "error"),
  // Sets or, without text, removes one status entry from a CLI extension.
  setStatus: (frame) => typeof frame.statusKey === "string" && optionalString(frame.statusText),
  // Sets or, without lines, removes one text widget from a CLI extension.
  setWidget: (frame) =>
    typeof frame.widgetKey === "string" &&
    (frame.widgetLines === undefined || isStringArray(frame.widgetLines)) &&
    optionalString(frame.widgetPlacement),
  // Sets the terminal window title.
  setTitle: null,
  // Replaces the text of the terminal input editor.
  set_editor_text: null,
  // Asks the host to open a URL.
  open_url: null,
} satisfies Record<
  Extract<RpcServerFrame, { type: "extension_ui_request" }>["method"],
  Validator | null
>;

/**
 * Decodes a supported event without exposing raw or unchecked fields to session owners.
 *
 * @param frame decoded JSON object from the transport. Example:
 * ```json
 * {
 *   "type": "message_start",
 *   "message": {
 *     "role": "assistant",
 *     "content": [
 *       {
 *         "type": "text",
 *         "text": "Hello"
 *       }
 *     ]
 *   }
 * }
 * ```
 * @param logger diagnostics sink that receives only allowlisted protocol names, never payloads
 * @returns a validated upstream-derived event, or undefined for unsupported envelopes
 */
export function decodeOmpEvent(frame: RawFrame, logger: LoggerPort): OmpEvent | undefined {
  // Look up only own protocol keys, so arbitrary names never enter diagnostics.
  const type =
    typeof frame.type === "string" && Object.hasOwn(EVENT_HANDLING, frame.type)
      ? (frame.type as keyof typeof EVENT_HANDLING)
      : undefined;
  const validate = type === undefined ? undefined : EVENT_HANDLING[type];

  // Valid events retain their original object and do not need copying.
  if (validate && validate(frame)) {
    return frame as RawFrame & OmpEvent;
  }

  // A single unfamiliar catalog entry must not discard the commands we can still render.
  if (type === "available_commands_update" && Array.isArray(frame.commands)) {
    logger.warn("Ignoring unsupported or malformed RPC command catalog entries.");

    return {
      type: "available_commands_update",
      commands: frame.commands.filter(isAvailableCommand),
    };
  }

  // Classify dropped frames without logging arbitrary CLI strings or inspecting unused payloads.
  const method = type === "extension_ui_request" ? uiMethod(frame) : undefined;
  const name =
    type === "extension_ui_request" ? `${type}/${method ?? "unknown"}` : (type ?? "unknown");
  const unused =
    type === "extension_ui_request"
      ? method !== undefined && UI_METHOD_HANDLING[method] === null
      : validate === null;
  if (unused) {
    logger.debug(`Ignoring unused RPC event: ${name}.`);
  } else {
    logger.warn(`Ignoring unsupported or malformed RPC event: ${name}.`);
  }

  return undefined;
}

/**
 * Reads a request method only when it is an own registry key.
 *
 * @param frame raw extension UI request
 * @returns the allowlisted method name, or undefined for anything else
 */
function uiMethod(frame: RawFrame): keyof typeof UI_METHOD_HANDLING | undefined {
  // Own-key lookup keeps prototype names and arbitrary CLI strings out of the registry.
  return typeof frame.method === "string" && Object.hasOwn(UI_METHOD_HANDLING, frame.method)
    ? (frame.method as keyof typeof UI_METHOD_HANDLING)
    : undefined;
}

/**
 * Checks a message lifecycle envelope without interpreting its contents.
 * @param frame raw message lifecycle event
 * @returns true when the message is present and its optional identifier is text
 */
function isMessageEnvelope(frame: RawFrame): boolean {
  // Message contents are adapted separately before display.
  return "message" in frame && optionalString(frame.messageId);
}

/**
 * Checks full assistant snapshots and projected streaming increments.
 * @param frame raw assistant update
 * @returns true when consumed update fields can be applied safely
 */
function isMessageUpdate(frame: RawFrame): boolean {
  // Projected increments require an addressable assistant message and a valid delta.
  if (!optionalString(frame.messageId)) {
    return false;
  }
  if (isRecord(frame.assistantMessageEvent) && !("partial" in frame.assistantMessageEvent)) {
    return (
      typeof frame.messageId === "string" &&
      isRecord(frame.message) &&
      frame.message.role === "assistant" &&
      isAssistantDelta(frame.assistantMessageEvent)
    );
  }

  // Full snapshots retain opaque message contents for the transcript adapter.
  return (
    "message" in frame &&
    (frame.assistantMessageEvent === undefined || isRecord(frame.assistantMessageEvent))
  );
}

/**
 * Checks identifiers and optional flags shared by tool execution events.
 * @param frame raw tool execution event
 * @returns true when the tool owner can consume the envelope
 */
function isToolExecution(frame: RawFrame): boolean {
  // Tool arguments and results remain opaque to the RPC layer.
  return (
    typeof frame.toolCallId === "string" &&
    typeof frame.toolName === "string" &&
    optionalString(frame.intent) &&
    (frame.isError === undefined || typeof frame.isError === "boolean")
  );
}

/**
 * Checks identifiers shared by host request cancellations.
 * @param frame raw cancellation event
 * @returns true when both request identifiers are text
 */
function isCancellation(frame: RawFrame): boolean {
  // Cancellation must identify its own request and the pending operation.
  return typeof frame.id === "string" && typeof frame.targetId === "string";
}

/**
 * Checks a worker payload without interpreting its domain fields.
 * @param frame raw worker lifecycle or progress event
 * @returns true when the worker owner can inspect the payload
 */
function hasPayload(frame: RawFrame): boolean {
  // Worker payload validation belongs to the worker owner.
  return isRecord(frame.payload);
}

/**
 * Checks a user request's presentation fields without deciding its answer.
 *
 * @param frame raw extension UI request
 * ```json
 * {
 *   "type": "extension_ui_request",
 *   "method": "select",
 *   "id": "select-1",
 *   "title": "Choose a format",
 *   "options": [
 *     "JSON",
 *     "YAML"
 *   ],
 *   "timeout": 30000
 * }
 * ```
 * @returns true when session dispatch can safely present or cancel the request
 */
function isUiRequest(frame: RawFrame): boolean {
  // Every request must be addressable.
  if (typeof frame.id !== "string") {
    return false;
  }
  const method = uiMethod(frame);
  if (
    frame.timeout !== undefined &&
    (typeof frame.timeout !== "number" || !Number.isFinite(frame.timeout))
  ) {
    return false;
  }

  // The registry supplies presentation checks for handled methods only.
  const validate = method === undefined ? null : UI_METHOD_HANDLING[method];
  return validate !== null && validate(frame);
}

/**
 * Checks the fields used by the command menu and title-generation capability check.
 *
 * @param value raw catalog entry. Example:
 * ```json
 * {
 *   "name": "rename",
 *   "source": "builtin",
 *   "description": "Rename the session",
 *   "input": {
 *     "hint": "[title]"
 *   }
 * }
 * ```
 * @returns true when all presentation fields have their upstream shapes
 */
function isAvailableCommand(
  value: unknown,
): value is Extract<OmpEvent, { type: "available_commands_update" }>["commands"][number] {
  // Catalog identity and optional presentation fields must be safe for the command menu.
  if (!isRecord(value) || typeof value.name !== "string" || !optionalString(value.description)) {
    return false;
  }
  if (
    typeof value.source !== "string" ||
    !["builtin", "skill", "extension", "custom", "mcp_prompt", "file"].includes(value.source)
  ) {
    return false;
  }
  if (value.aliases !== undefined && !isStringArray(value.aliases)) {
    return false;
  }
  if (value.input !== undefined && (!isRecord(value.input) || !optionalString(value.input.hint))) {
    return false;
  }
  return (
    value.subcommands === undefined ||
    (Array.isArray(value.subcommands) &&
      value.subcommands.every(
        (command: unknown) =>
          isRecord(command) &&
          typeof command.name === "string" &&
          optionalString(command.description) &&
          optionalString(command.usage),
      ))
  );
}

/**
 * Checks a projected assistant update before the transcript applies its increment.
 *
 * @param event raw streaming assistant event without a full partial snapshot. Examples:
 * ```json
 * {
 *   "type": "text_delta",
 *   "contentIndex": 0,
 *   "delta": "Hello"
 * }
 * ```
 * ```json
 * {
 *   "type": "text_end",
 *   "contentIndex": 0,
 *   "content": "Hello"
 * }
 * ```
 * @returns true when the update's required fields can be consumed safely
 */
function isAssistantDelta(event: RawFrame): boolean {
  // Start and terminal updates do not address a content block.
  switch (event.type) {
    case "start":
      return true;
    case "done":
      return (
        "message" in event &&
        (event.reason === "stop" || event.reason === "length" || event.reason === "toolUse")
      );
    case "error":
      return "error" in event && (event.reason === "aborted" || event.reason === "error");
  }

  // Content updates must address a non-negative integer index.
  if (
    typeof event.contentIndex !== "number" ||
    !Number.isSafeInteger(event.contentIndex) ||
    event.contentIndex < 0
  ) {
    return false;
  }
  switch (event.type) {
    case "text_start":
    case "thinking_start":
    case "toolcall_start":
      return true;
    case "text_delta":
    case "thinking_delta":
    case "toolcall_delta":
      return typeof event.delta === "string";
    case "text_end":
    case "thinking_end":
      return typeof event.content === "string";
    case "image_end":
      return (
        isRecord(event.content) &&
        event.content.type === "image" &&
        typeof event.content.data === "string" &&
        typeof event.content.mimeType === "string"
      );
    case "toolcall_end":
      return (
        isRecord(event.toolCall) &&
        event.toolCall.type === "toolCall" &&
        typeof event.toolCall.id === "string" &&
        typeof event.toolCall.name === "string" &&
        isRecord(event.toolCall.arguments)
      );
    default:
      return false;
  }
}

/**
 * Checks one side-question turn: the opening turn of a topic or one follow-up.
 *
 * @param value raw turn fields
 * @returns true when the turn has its upstream shape
 */
function isBtwTurn(value: unknown): boolean {
  // The status must be one omp writes, and both timestamps numbers.
  return (
    isRecord(value) &&
    (value.images === undefined || Array.isArray(value.images)) &&
    typeof value.question === "string" &&
    typeof value.answer === "string" &&
    typeof value.createdAt === "number" &&
    typeof value.updatedAt === "number" &&
    optionalString(value.error) &&
    typeof value.status === "string" &&
    BTW_STATUSES.includes(value.status)
  );
}

/**
 * Checks a side-question topic: its opening turn, identity and follow-up turns.
 *
 * @param value raw topic
 * @returns true when the topic can be shown without further checks
 */
export function isBtwRecord(value: unknown): value is BtwTopic {
  // A topic is addressable by id and every follow-up has the shape of a turn.
  return (
    isBtwTurn(value) &&
    isRecord(value) &&
    typeof value.id === "string" &&
    (value.followUps === undefined ||
      (Array.isArray(value.followUps) && value.followUps.every(isBtwTurn)))
  );
}

/**
 * Checks an optional string without coercing CLI data.
 *
 * @param value raw optional field
 * @returns true when absent or a string
 */
function optionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

/**
 * Checks a list whose members are displayed as text.
 *
 * @param value raw list
 * @returns true when every member is a string
 */
function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === "string");
}
