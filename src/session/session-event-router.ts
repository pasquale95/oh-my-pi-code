// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { isLowSignalTitleInput } from "@oh-my-pi/pi-coding-agent/tiny/text";
import { randomUUID } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import type { HostToolHandlerPort, HostUriHandlerPort } from "../ports/host-bridge";
import type { LoggerPort } from "../ports/platform";
import type { NotifierPort } from "../ports/ui";
import { errorMessage } from "../protocol/errors";
import { liveGoal, type Goal } from "../protocol/goal";
import type {
  ExtensionWidget,
  GoalMarkDetails,
  HostDelta,
  ModeMark,
  NoticeDetails,
} from "../protocol/host-state";
import { STEER_TAKEOVER_LABEL } from "../protocol/host-state";
import { isRecord } from "../protocol/json";
import type {
  OmpEvent,
  RpcAvailableSlashCommand,
  RpcSessionState,
  SessionEntry,
} from "../protocol/omp";
import type { OmpClient } from "../rpc/client";
import type { BtwStore } from "./btw-store";
import { isGuidedGoalInterview } from "./guided-goal";
import type { PendingRequests } from "./pending-requests";
import type { PromptQueue } from "./prompt-queue";
import type { SessionCommands } from "./session-commands";
import type { SubagentStore } from "./subagent-store";
import { selectActivePath } from "./transcript-hydrator";
import { textOf, type TranscriptEvent, type TranscriptStore } from "./transcript-store";

type ExtensionUiRequestEvent = Extract<OmpEvent, { type: "extension_ui_request" }>;
type SubagentEvent = Extract<OmpEvent, { type: "subagent_lifecycle" | "subagent_progress" }>;
type AgentEndEvent = Extract<OmpEvent, { type: "agent_end" }>;
type LoopState = RpcSessionState["loop"];

// Terminal control sequences: an escape, `[`, parameters with `;` or `:`, and a final letter.
const TERMINAL_SEQUENCE = /\u001b\[[0-?]*[ -/]*[@-~]/g;

/**
 * Removes terminal codes, including the colon form of colors that stripVTControlCharacters leaves visible.
 *
 * @param text text an extension wrote for a terminal
 * @returns the plain text
 */
function plainText(text: string): string {
  return stripVTControlCharacters(text.replace(TERMINAL_SEQUENCE, ""));
}

/**
 * Tells whether a finished tool call ran `propose` successfully. omp mounts
 * `propose` as a tool only without `bash`; with `bash`, the model runs it as a
 * command and the `bash` result lists it among its tool commands, also when a
 * later shell command fails the call.
 *
 * @param toolName the finished call's tool
 * @param isError whether the call as a whole failed
 * @param result the call's untrusted result
 * @returns true for a successful `propose` call, or a `bash` call whose `propose` command succeeded
 */
function ranPropose(toolName: string, isError: boolean, result: unknown): boolean {
  if (toolName === "propose") {
    return !isError;
  }

  // A `bash` call records each tool command it dispatched with that command's own exit code.
  return (
    toolName === "bash" &&
    isRecord(result) &&
    isRecord(result.details) &&
    Array.isArray(result.details.toolCommands) &&
    result.details.toolCommands.some(
      (command) =>
        isRecord(command) &&
        command.tool === "propose" &&
        command.mode === "execute" &&
        command.exitCode === 0,
    )
  );
}

/**
 * Checks whether the CLI exposes generated rename support.
 *
 * @param commands available slash commands
 * @returns true when bare `/rename` generates a title
 */
function supportsGeneratedRename(commands: readonly RpcAvailableSlashCommand[]): boolean {
  return commands.some((command) => command.name === "rename" && command.input?.hint === "[title]");
}

/**
 * Gets the visible text from the most recent user entry.
 *
 * @param entries current transcript entries
 * @returns user text, or undefined when the last entry is not user-authored
 */
function userTextFromLastEntry(entries: readonly SessionEntry[]): string | undefined {
  const entry = entries.at(-1);
  if (!entry || entry.type !== "message" || entry.message.role !== "user") {
    return undefined;
  }

  // Preserve text-only and image-bearing user content as title input.
  const { content } = entry.message;
  if (typeof content === "string") {
    return content;
  }

  return content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n")
    .trim();
}

/**
 * Routes each CLI frame to the collaborator that owns it and translates
 * transcript changes into the deltas the webview renders.
 */
export class SessionEventRouter {
  #isStreaming = false;
  // Repetitions seen since the loop turned on.
  #loopRuns = 0;
  // Dividers of a loop or goal that paused during a turn whose last rows have not arrived yet.
  #heldMarks: ModeMark[] = [];
  // Whether the latest reply of the current run ended in a provider error.
  #hasReplyFailed = false;
  // Whether a `/guided-goal` interview asks the user questions.
  #isInterviewing = false;
  // Counts the runs omp started, so a run that already ended still shows.
  #runCount = 0;
  // Each token identifies the current operation so a cancelled or replaced call cannot reply late.
  #pendingHostTools = new Map<string, symbol>();
  #pendingHostUris = new Map<string, symbol>();
  // Status texts CLI extensions set, by key; omp keeps them for the process, so session changes keep them too.
  #statuses = new Map<string, string>();
  // Widgets CLI extensions set, by key. Every update stores a new object, so a session change can tell old from new.
  #widgets = new Map<string, ExtensionWidget>();
  // Advisors the agent is paused for at a turn boundary, or undefined when it is not paused.
  #advisorWait: readonly string[] | undefined;

  /**
   * Creates a router bound to the active session collaborators.
   *
   * @param client answers host service frames
   * @param transcript receives transcript lifecycle frames
   * @param queue owns prompt delivery and steering
   * @param commands owns session state and mode toggles
   * @param subagents owns the worker registry
   * @param btw owns the side questions
   * @param pendingRequests owns unanswered UI requests
   * @param hostTools serves host tool calls
   * @param hostUris serves host URI requests
   * @param isInactive reports whether live session work may still publish
   * @param rejectDisconnected answers blocking requests on a dead connection
   * @param emit publishes state deltas
   * @param logger records ignored or failed frames
   * @param notifier shows failures of side-question history to the user
   * @param onCompaction reports automatic or manual compaction progress and its committed outcome
   * @param onIdle retries deferred history work at a yielded turn boundary
   */
  constructor(
    private readonly client: OmpClient,
    private readonly transcript: TranscriptStore,
    private readonly queue: PromptQueue,
    private readonly commands: SessionCommands,
    private readonly subagents: SubagentStore,
    private readonly btw: BtwStore,
    private readonly pendingRequests: PendingRequests,
    private readonly hostTools: HostToolHandlerPort,
    private readonly hostUris: HostUriHandlerPort,
    private readonly isInactive: () => boolean,
    private readonly rejectDisconnected: (event: OmpEvent) => void,
    private readonly emit: (delta: HostDelta) => void,
    private readonly logger: LoggerPort,
    private readonly notifier: NotifierPort,
    private readonly onCompaction: (
      active: boolean,
      committed: boolean,
      willRetry: boolean,
    ) => void,
    private readonly onIdle: () => void,
  ) {}

  /**
   * Reports whether a turn is in flight.
   *
   * @returns true between agent_start and a terminal turn boundary
   */
  isStreaming(): boolean {
    return this.#isStreaming;
  }

  /**
   * Counts the runs omp started. Two equal reads mean that none started in between, not even a
   * short one that already ended.
   *
   * @returns the number of runs since the controller exists
   */
  runCount(): number {
    return this.#runCount;
  }

  /**
   * Reports whether a `/guided-goal` interview asks the user questions, so that a short message
   * is an answer. As in omp's terminal, it lasts until a goal exists or the agent uses a tool.
   *
   * @returns true from the interview's start until then
   */
  isInterviewing(): boolean {
    return this.#isInterviewing;
  }

  /**
   * Clears turn state for a replaced session.
   */
  clearStreaming(): void {
    this.#isStreaming = false;
    this.#isInterviewing = false;
    this.#heldMarks = [];
    this.#setAdvisorWait(undefined);
  }

  /**
   * Clears turn state and cancels pending host requests when the connection cannot resume work.
   */
  interrupt(): void {
    // Discard streaming state when interrupted work can no longer finish.
    this.#isStreaming = false;
    this.#isInterviewing = false;
    this.#heldMarks = [];
    this.#setAdvisorWait(undefined);

    // Settle each request once and invalidate its token before an editor result can arrive.
    for (const id of this.#pendingHostTools.keys()) {
      this.#cancelHostTool(id);
    }
    for (const id of this.#pendingHostUris.keys()) {
      this.#cancelHostUri(id);
    }

    // Statuses and widgets belong to the retired omp process, so a restart that fails must not keep showing them.
    if (this.#statuses.size > 0) {
      this.#statuses.clear();
      this.emit({ kind: "statusLine", value: [] });
    }
    this.dropWidgets(this.widgets());
  }

  /**
   * Lists the status texts CLI extensions set.
   *
   * @returns the texts in the order their keys first arrived
   */
  statusLine(): readonly string[] {
    return [...this.#statuses.values()];
  }

  /**
   * Stores or removes one extension status and publishes the line when it changed.
   *
   * @param key the extension's status key
   * @param text the new text, or undefined to remove the entry as omp does
   */
  #setStatus(key: string, text: string | undefined): void {
    const value = text === undefined ? undefined : plainText(text);

    // An extension may repeat the same text on every update, which changes nothing on screen.
    if (value === undefined ? !this.#statuses.has(key) : this.#statuses.get(key) === value) {
      return;
    }

    // omp removes an entry only when its text is absent, so an empty text stays.
    if (value === undefined) {
      this.#statuses.delete(key);
    } else {
      this.#statuses.set(key, value);
    }
    this.emit({ kind: "statusLine", value: this.statusLine() });
  }

  /**
   * Lists the widgets CLI extensions set.
   *
   * @returns the widgets in the order they were first set
   */
  widgets(): readonly ExtensionWidget[] {
    return [...this.#widgets.values()];
  }

  /**
   * Removes the given widgets, except those an extension has set again since they were listed.
   * omp's `session_switch` hooks run before it confirms the change, so the new session's widgets
   * are already here by then.
   *
   * @param widgets the widgets to remove, as `widgets()` listed them
   */
  dropWidgets(widgets: readonly ExtensionWidget[]): void {
    // An update stores a new object, so only an untouched widget is still the listed one.
    const stale = widgets.filter((widget) => this.#widgets.get(widget.key) === widget);
    if (stale.length === 0) {
      return;
    }
    for (const widget of stale) {
      this.#widgets.delete(widget.key);
    }
    this.emit({ kind: "widgets", value: this.widgets() });
  }

  /**
   * Stores or removes one extension widget and publishes the widgets when they changed.
   *
   * @param key the extension's widget key
   * @param lines the new lines, or undefined to remove the widget as omp does
   * @param placement the side of the message box; omp's default is above
   */
  #setWidget(key: string, lines: readonly string[] | undefined, placement?: string): void {
    // Without lines, omp removes the widget.
    const previous = this.#widgets.get(key);
    if (lines === undefined) {
      if (previous) {
        this.dropWidgets([previous]);
      }

      return;
    }

    // A widget that changes sides goes after the ones already there, as in the terminal.
    const widget: ExtensionWidget = {
      key,
      text: plainText(lines.join("\n")),
      placement: placement === "belowEditor" ? "belowEditor" : "aboveEditor",
    };
    const hasMoved = previous !== undefined && previous.placement !== widget.placement;
    if (hasMoved) {
      this.#widgets.delete(key);
    }
    this.#widgets.set(key, widget);

    // An extension may repeat the same widget on every update, which changes nothing on screen.
    if (hasMoved || previous?.text !== widget.text) {
      this.emit({ kind: "widgets", value: this.widgets() });
    }
  }

  /**
   * Lists the advisors the agent is paused for.
   *
   * @returns the named advisors, empty for the default advisor, or undefined when the agent is not paused
   */
  advisorWait(): readonly string[] | undefined {
    return this.#advisorWait;
  }

  /**
   * Stores the advisor review pause and publishes it when it changed.
   *
   * @param advisors the named advisors the agent waits for, or undefined when the pause ended
   */
  #setAdvisorWait(advisors: readonly string[] | undefined): void {
    // Skip redundant updates when the pause state did not change.
    if (this.#advisorWait === advisors) {
      return;
    }

    // Record the new pause state and notify the view.
    this.#advisorWait = advisors;
    this.emit({ kind: "advisorWait", value: advisors });
  }

  /**
   * Single entry point for every frame the client emits; routes each type to
   * its owner.
   *
   * @param event the frame the CLI emitted
   */
  handle(event: OmpEvent): void {
    // Answer blocking requests without running editor work when the session is inactive.
    if (this.isInactive()) {
      this.rejectDisconnected(event);

      return;
    }

    switch (event.type) {
      // Transcript lifecycle frames update the store and publish the resulting deltas.
      case "message_start":
      case "message_update":
      case "message_end":
      case "tool_execution_start":
        this.#handleTranscript(event);

        return;
      // A returned call reports only its background job, whose output its card keeps showing.
      case "tool_execution_update": {
        if (this.transcript.isReturnedCall(event.toolCallId)) {
          const updated = this.transcript.updateJob(event.toolCallId, event.partialResult);
          if (updated) {
            this.emit({ kind: "entryReplaced", entry: updated });
          } else {
            this.transcript.apply(event);
          }

          return;
        }
        this.#handleTranscript(event);

        return;
      }
      // omp sends no state frame for direct Todo changes, so read the plan again.
      // A `view` call only reads the plan, as omp itself treats it. An approved plan ends
      // plan mode with no reply text, so a finished `propose` call reads the state too.
      case "tool_execution_end":
        this.#handleTranscript(event);
        if (
          ranPropose(event.toolName, event.isError === true, event.result) ||
          (event.toolName === "todo" &&
            !event.isError &&
            !(
              isRecord(event.result) &&
              isRecord(event.result.details) &&
              event.result.details.op === "view"
            ))
        ) {
          this.commands
            .refresh()
            .catch((error) =>
              this.logger.warn(`state refresh after a tool failed: ${errorMessage(error)}`),
            );
        }

        return;
      // Changes made outside the Todo tool, such as in an eval cell, arrive with the whole plan.
      case "todo_updated": {
        const sessionState = this.commands.sessionState;
        if (sessionState) {
          this.commands.apply({ ...sessionState, todoPhases: event.phases });
        }

        return;
      }
      // The loop started, moved on, paused or ended.
      case "loop_updated": {
        const previous = this.commands.sessionState?.loop;
        this.#markLoopChange(previous, event.loop);
        this.commands.applyLoop(event.loop);
        if (previous && previous.state !== "running" && !event.loop) {
          this.queue.releaseHeld();
        }

        return;
      }
      // The goal started, used tokens, changed status or ended.
      case "goal_updated": {
        const { sessionState } = this.commands;
        if (sessionState) {
          this.#markGoalChange(liveGoal(sessionState.goal), event.state?.goal);
        }
        this.commands.applyGoal(event.state ?? null);
        if (event.state) {
          this.#isInterviewing = false;
        }

        return;
      }
      // The user paused the agents, or let them continue.
      case "paused_changed":
        this.commands.applyPaused(event.paused);

        return;
      // Subagent lifecycle and progress frames update the worker registry.
      case "subagent_lifecycle":
      case "subagent_progress":
        this.#handleSubagent(event);

        return;
      // Side questions live in their own store, never in the transcript.
      case "btw_delta":
        this.btw.applyDelta(event.recordId, event.delta);

        return;
      case "btw_record":
        this.btw.applyRecord(event.record);

        return;
      // Compaction reports its progress through events, whichever command started it.
      case "auto_compaction_start":
      case "manual_compaction_start":
        this.onCompaction(true, false, false);

        return;
      case "auto_compaction_end":
        this.onCompaction(false, !event.aborted && event.result !== undefined, event.willRetry);

        return;
      case "manual_compaction_end": {
        const committed = !event.aborted && event.result !== undefined;
        this.onCompaction(false, committed, false);
        // A committed compaction changed the context usage, which omp reports only through get_state.
        if (committed) {
          this.commands
            .refresh()
            .catch((error) =>
              this.logger.warn(`compaction state refresh failed: ${errorMessage(error)}`),
            );
        }

        return;
      }
      // Turn boundaries control streaming; prompt results settle only their correlated delivery.
      case "agent_start":
        this.#isStreaming = true;
        this.#runCount++;
        this.#hasReplyFailed = false;
        this.queue.noteRunStarted();
        this.emit({ kind: "streaming", value: true });

        return;
      case "agent_end":
        this.#handleAgentEnd(event);

        return;
      // The agent pauses inside its run until its advisors catch up on review.
      case "advisor_catchup_start":
        this.#setAdvisorWait(event.advisors);

        return;
      case "advisor_catchup_end":
        this.#setAdvisorWait(undefined);

        return;
      // A resume omp admitted but never ran ends with the session settling instead of an agent_end.
      case "session_settled":
        this.queue.noteSettled();
        // An active goal now waits for the user, which the dock reads from the state.
        if (liveGoal(this.commands.sessionState?.goal)?.status === "active") {
          this.commands
            .refresh()
            .catch((error) =>
              this.logger.warn(`settled state refresh failed: ${errorMessage(error)}`),
            );
        }

        return;
      case "prompt_result":
        if (event.id) {
          this.queue.settleEcho(event.id);
          this.queue.settlePromptResult(event.id, event.agentInvoked);
        }

        return;
      // Session metadata frames update the command list and conversation title.
      case "available_commands_update":
        this.commands.setAvailableCommands(event.commands);

        return;
      case "session_info_update":
        this.#handleTitle(event);

        return;
      // UI requests go to the pending-request owner, which collects the user's answer.
      case "extension_ui_request":
        this.#handleExtensionUiRequest(event);

        return;
      // Host service requests have already passed the RPC boundary validator.
      case "host_tool_call":
        void this.#serveHostTool(event);

        return;
      case "host_uri_request":
        void this.#serveHostUri(event);

        return;
      // Cancellation settles the original request and suppresses a late editor result.
      case "host_tool_cancel":
        this.#cancelHostTool(event.targetId);

        return;
      case "host_uri_cancel":
        this.#cancelHostUri(event.targetId);

        return;
      // Surface protocol and extension errors without inventing a turn boundary.
      case "rpc_frame_error":
        this.#handleFrameError(event.error, event.originalType === "message_end");

        return;
      case "extension_error":
        this.#appendNotice(`Extension error: ${event.error}`, { kind: "error" });

        return;
      // omp's warnings and errors, such as a compaction that cannot free enough context.
      // Info notices are transient status in the terminal, so they stay out of the transcript,
      // except the reason why a loop ended.
      case "notice":
        // A side question's history could not be read or saved; the transcript is not its place.
        if (event.source === "btw-history") {
          this.notifier.error(event.message);

          return;
        }
        if (event.level !== "info" || event.source === "loop") {
          this.#appendNotice(event.message, { kind: "notification", level: event.level });
        }

        return;
      // Slash-command replies appear as notices outside the agent transcript.
      case "command_output":
        this.#handleCommandOutput(event.text);

        return;
      // A changed setting, such as a model preset switch, is reported only through get_state.
      // A changed model, including one that wakes an advisor, is reported the same way.
      case "config_update":
      case "model_changed":
        this.commands
          .refresh()
          .catch((error) =>
            this.logger.warn(`config state refresh failed: ${errorMessage(error)}`),
          );

        return;
    }
  }

  /**
   * Routes validated UI requests to their owner without deciding the user's answer.
   *
   * @param event UI request from the CLI
   */
  #handleExtensionUiRequest(event: ExtensionUiRequestEvent): void {
    // The RPC boundary validates fields; pending requests retain form semantics.
    switch (event.method) {
      // An HTML form is shown as the question card.
      case "form":
        this.pendingRequests.openForm({
          id: event.id,
          html: event.html,
          timeout: event.timeout,
        });

        return;
      // Cancellation closes an earlier request and does not itself need a reply.
      case "cancel":
        this.pendingRequests.cancel(event.targetId);

        return;
      // Plugin notifications need no reply; they keep omp's level for their card.
      case "notify":
        this.#appendNotice(event.message, { kind: "notification", level: event.notifyType });

        return;
      // A status entry needs no reply.
      case "setStatus":
        this.#setStatus(event.statusKey, event.statusText);

        return;
      // A widget needs no reply.
      case "setWidget":
        this.#setWidget(event.widgetKey, event.widgetLines, event.widgetPlacement);

        return;
      // Selection requests may represent tool approvals or ordinary choices.
      case "select":
        this.#handleSelect(event);

        return;
      // Confirm, input and editor requests become forms until the user answers.
      case "confirm":
        this.pendingRequests.addGeneric({
          method: "confirm",
          requestId: event.id,
          title: event.title,
          message: event.message,
        });

        return;
      case "input":
        this.pendingRequests.addGeneric({
          method: "input",
          requestId: event.id,
          title: event.title,
          placeholder: event.placeholder,
        });

        return;
      case "editor":
        this.#handleEditor(event);

        return;
    }
  }

  /**
   * Applies one transcript frame and publishes its delta.
   *
   * @param event the transcript frame
   */
  #handleTranscript(event: TranscriptEvent): void {
    // During the steer handoff window the dying turn's aborted assistant
    // message still carries omp's user-interrupt label; the user asked for
    // a takeover, so show "Steering..." instead. Rewritten before the store
    // applies the frame, so both the entry and its delta carry the new label.
    if (this.queue.isSteering()) {
      relabelSteerAbortedAssistant(event);
    }

    // Automatic job deliveries update worker state without becoming transcript rows.
    if (event.type === "message_end") {
      this.subagents.restoreResult(event.message);
      if (isRecord(event.message) && event.message.role === "assistant") {
        this.#hasReplyFailed = event.message.stopReason === "error";
      }
    }
    const skillCount = this.transcript.skills.size;
    const appended = this.transcript.apply(event);
    if (this.transcript.skills.size > skillCount) {
      this.emit({ kind: "skills", value: [...this.transcript.skills.keys()] });
    }
    this.#emitTranscriptDelta(event, appended);
    this.#maybeStartAutoTitle(appended);

    // The interview starts with omp's instructions, read before the transcript shows them as the
    // command. A tool call means the questions are over.
    if (event.type === "tool_execution_start") {
      this.#isInterviewing = false;
    } else if (
      event.type === "message_end" &&
      isRecord(event.message) &&
      event.message.role === "user" &&
      isGuidedGoalInterview(textOf(event.message.content))
    ) {
      this.#isInterviewing = true;
    }

    // omp reports context usage through get_state, not through transcript deltas.
    if (event.type === "message_end") {
      this.commands
        .refresh()
        .catch((error) => this.logger.warn(`message state refresh failed: ${errorMessage(error)}`));
    }
  }

  /**
   * Renders ordinary editor requests independently of question forms.
   *
   * @param request the editor request frame
   */
  #handleEditor(request: Extract<ExtensionUiRequestEvent, { method: "editor" }>): void {
    this.pendingRequests.addGeneric({
      method: "editor",
      requestId: request.id,
      title: request.title,
      prefill: request.prefill,
    });
  }

  /**
   * Adds a divider to the transcript when the loop repeated or paused. omp itself says
   * when a loop turns on or off, and why it ended.
   *
   * @param previous the loop before this change, absent until the first state read
   * @param loop the loop now, or null once it ended
   */
  #markLoopChange(previous: LoopState | undefined, loop: LoopState): void {
    this.#placeHeldMarks();

    // A new loop counts its repetitions from the start.
    if (!previous || !loop) {
      this.#loopRuns = 0;

      return;
    }

    if (loop.state === "paused" && previous.state !== "paused") {
      this.#markPause({ customType: "loop", details: { change: "paused" } });

      return;
    }

    // omp reports a running loop as running again only when it counts a repetition.
    // A count limit already numbers the repetitions; other loops are counted here.
    if (previous.state === "running" && loop.state === "running") {
      this.#loopRuns++;
      this.#appendModeMark({
        customType: "loop",
        details:
          loop.limit?.kind === "iterations"
            ? {
                change: "repeated",
                run: loop.limit.initial - loop.limit.remaining,
                total: loop.limit.initial,
              }
            : { change: "repeated", run: this.#loopRuns },
      });
    }
  }

  /**
   * Adds a divider to the transcript when the goal started, ended or changed status.
   *
   * @param previous the goal before this change, absent when the session had none
   * @param goal the goal omp reports now, also when it just ended
   */
  #markGoalChange(previous: Goal | undefined, goal: Goal | undefined): void {
    const change = goalChange(previous, goal);
    if (change === "paused") {
      this.#markPause({ customType: "goal", details: { change } });
    } else if (change) {
      this.#placeHeldMarks();
      this.#appendModeMark({ customType: "goal", details: { change } });
    }
  }

  /**
   * Adds the divider of a pause. omp pauses before a stopped turn reports its last rows, so
   * during a turn the divider waits for its end.
   *
   * @param mark the divider
   */
  #markPause(mark: ModeMark): void {
    this.#heldMarks.push(mark);
    if (!this.#isStreaming) {
      this.#placeHeldMarks();
    }
  }

  /**
   * Adds the dividers of pauses that waited for their turn to end.
   */
  #placeHeldMarks(): void {
    const marks = this.#heldMarks;
    this.#heldMarks = [];
    for (const mark of marks) {
      this.#appendModeMark(mark);
    }
  }

  /**
   * Adds a loop or goal divider to the transcript and publishes it.
   *
   * @param mark the divider
   */
  #appendModeMark(mark: ModeMark): void {
    this.emit({ kind: "entriesAppended", entries: [this.transcript.appendModeMark(mark)] });
  }

  /**
   * Applies one subagent lifecycle or progress frame.
   *
   * @param event the subagent frame
   */
  #handleSubagent(event: SubagentEvent): void {
    const payload = event.payload;
    const progress = isRecord(payload) && isRecord(payload.progress) ? payload.progress : undefined;
    const status =
      event.type === "subagent_lifecycle" && isRecord(payload) ? payload.status : progress?.status;
    this.subagents.applyPayload(payload, status);
  }

  /**
   * Settles an agent end and advances follow-ups once the agent yields.
   *
   * @param event the agent end emitted by the CLI
   */
  #handleAgentEnd(event: AgentEndEvent): void {
    // A continuation the agent has not yielded keeps follow-ups for the resumed run.
    const yielded = event.yielded ?? event.isTerminal !== false;

    // Publish the streaming transition; a yielded pause still keeps the turn open.
    this.#isStreaming = false;
    this.emit({ kind: "streaming", value: false });
    this.#placeHeldMarks();
    // A pause for advisor review never outlives the run, even if its end event is lost.
    this.#setAdvisorWait(undefined);
    if (!yielded) {
      return;
    }

    // omp has persisted the finished turn, so adopt those ids; a message sent in
    // this session becomes branchable without waiting for a reload.
    if (this.transcript.needsPersistedUserIds()) {
      void this.#adoptPersistedUserIds();
    }

    // A provider error in the run's last reply pauses a loop, but omp reports the pause only after
    // this event. The event itself can lack the reply, because omp trims long runs to fit a frame.
    const isLoopFailing =
      this.#hasReplyFailed && this.commands.sessionState?.loop?.state === "running";

    // Leave follow-up delivery to steering while its replacement prompt is in flight.
    if (this.queue.isSteering()) {
      this.queue.noteHeldRunEnd();
    } else if (!isLoopFailing) {
      this.queue.flushNext();
    }

    // Follow-up delivery may have started another turn, so the controller checks idle again.
    this.onIdle();
  }

  /**
   * Reads the persisted user entry ids on the active path and adopts them for the
   * displayed rows, which until now carried only synthetic identities.
   *
   * @returns resolves after the ids were adopted, or the read left them unchanged
   */
  async #adoptPersistedUserIds(): Promise<void> {
    try {
      const { entries, leafId } = await this.client.send({ type: "get_entries" });
      if (this.isInactive()) {
        return;
      }

      // Only the active path can be branched from, in the order its rows render. A hidden
      // history starts where the loaded transcript starts, so a newer compaction cannot move it.
      const path = selectActivePath(entries, leafId);
      const earlier = this.transcript.earlierHistory;
      const start =
        earlier?.expanded === false ? path.findIndex((e) => e.id === earlier.beforeEntryId) : 0;
      const visible = start >= 0 ? path.slice(start) : [];
      const ids: string[] = [];
      for (const entry of visible) {
        const message = entry.type === "message" ? entry.message : undefined;
        if (isRecord(message) && message.role === "user" && typeof entry.id === "string") {
          ids.push(entry.id);
        }
      }
      if (!this.transcript.adoptPersistedUserIds(ids)) {
        return;
      }

      // Publish branch eligibility without replacing rows or disturbing live state.
      this.emit({
        kind: "branchableEntryIds",
        value: [...this.transcript.branchableEntryIds],
      });
    } catch (error) {
      // The next history load will try again; nothing on screen needs to change.
      this.logger.warn(`Could not adopt persisted entry ids: ${errorMessage(error)}`);
    }
  }

  /**
   * Applies a generated title for the active session only. omp generates the
   * session title in the background and notifies us here; a title for another
   * (stale) session id must not overwrite the active conversation's title right
   * after a switch.
   *
   * @param event the session title update
   */
  #handleTitle(event: Extract<OmpEvent, { type: "session_info_update" }>): void {
    const sessionState = this.commands.sessionState;
    this.commands.releaseAutoTitle(event.sessionId);
    if (!sessionState || event.sessionId !== sessionState.sessionId) {
      return;
    }
    this.commands.apply({ ...sessionState, sessionName: event.title });
  }

  /**
   * Routes approval-shaped selections separately from ordinary generic prompts.
   *
   * @param request the select request frame to correlate
   */
  #handleSelect(request: Extract<ExtensionUiRequestEvent, { method: "select" }>): void {
    // omp flags every select that asks for a permission; any other select is a plain choice.
    if (request.approval === true) {
      this.pendingRequests.addApproval(request);

      return;
    }
    this.pendingRequests.addGeneric({
      method: "select",
      requestId: request.id,
      title: request.title,
      options: request.options,
      optionDetails: request.optionDetails,
    });
  }

  /**
   * Shows a slash command's reply after updating any mode it reports.
   *
   * @param text the command output
   */
  #handleCommandOutput(text: string): void {
    // A generated title that failed or was refused may retry on the next message.
    if (
      text.startsWith("Could not generate a session title.") ||
      text.startsWith("Rename failed:")
    ) {
      this.commands.releaseAutoTitle();
    }

    // Mode replies also drive the dock indicators, and stay visible like any other reply.
    const changedStateMode = this.commands.applyModeOutput(text);
    this.#appendNotice(text, { kind: "command" });
    // omp reports the state-tracked modes only through get_state.
    if (changedStateMode) {
      this.commands
        .refresh()
        .catch((error) => this.logger.warn(`mode state refresh failed: ${errorMessage(error)}`));
    }
  }

  /**
   * Adds a notice to the transcript and publishes it.
   *
   * @param text the notice to show
   * @param details what produced the notice
   */
  #appendNotice(text: string, details: NoticeDetails): void {
    const entry = this.transcript.appendNotice(text, details);
    this.emit({ kind: "entriesAppended", entries: [entry] });
  }

  /**
   * Makes a transport failure visible and clears a preview only when its terminal frame was lost.
   *
   * @param error transport error reported by the CLI
   * @param replacesPreview whether the dropped frame was the preview's terminal message frame
   */
  #handleFrameError(error: string, replacesPreview: boolean): void {
    // A missing message_end would otherwise leave the previous preview on screen.
    if (replacesPreview) {
      this.transcript.discardStreamingMessage();
      this.emit({ kind: "streamingMessage", value: undefined });
    }

    // Display the failure without marking the agent turn as complete.
    this.#appendNotice(`RPC frame error: ${error}`, { kind: "error" });
  }

  /**
   * Cancels a pending host tool request without trying to abort its VS Code operation.
   *
   * @param targetId host tool request id to settle
   */
  #cancelHostTool(targetId: string): void {
    // Removing the token prevents the in-flight editor operation from replying later.
    if (!this.#pendingHostTools.delete(targetId)) {
      return;
    }

    // Answer the original request once; the cancellation frame itself needs no reply.
    this.client.sendResponse({
      type: "host_tool_result",
      id: targetId,
      isError: true,
      result: {
        content: [{ type: "text", text: "Host tool request was cancelled." }],
        isError: true,
      },
    });
  }

  /**
   * Cancels a pending host URI request without trying to abort its VS Code operation.
   *
   * @param targetId host URI request id to settle
   */
  #cancelHostUri(targetId: string): void {
    // Removing the token prevents the in-flight URI operation from replying later.
    if (!this.#pendingHostUris.delete(targetId)) {
      return;
    }

    // Answer the original request once; the cancellation frame itself needs no reply.
    this.client.sendResponse({
      type: "host_uri_result",
      id: targetId,
      isError: true,
      error: "Host URI request was cancelled.",
    });
  }

  /**
   * host_tool_call has no counterpart to disengage into — unlike
   * extension_ui_request, there is no generic modal that could render an
   * arbitrary tool call, so every call is answered directly. Errors from the
   * handler (e.g. an unknown tool name) still produce exactly one
   * host_tool_result rather than propagating, since a dropped frame here is a
   * hung agent turn just like everywhere else in this protocol.
   *
   * @param event the host_tool_call frame to serve
   * @returns resolves once the result response is sent
   */
  async #serveHostTool(event: Extract<OmpEvent, { type: "host_tool_call" }>): Promise<void> {
    // Track this invocation separately so cancellation or a replacement invalidates its result.
    const token = Symbol();
    this.#pendingHostTools.set(event.id, token);
    try {
      // Run the editor operation and send its result only while this invocation owns the id.
      const result = await this.hostTools.handle(event.toolName, event.arguments);
      if (this.#pendingHostTools.get(event.id) !== token) {
        return;
      }
      this.#pendingHostTools.delete(event.id);
      this.client.sendResponse({
        type: "host_tool_result",
        id: event.id,
        result: {
          content: result.content.map((content) => ({ ...content })),
          isError: result.isError,
        },
        isError: result.isError,
      });
    } catch {
      // A failed operation still needs an error reply unless cancellation already settled it.
      if (this.#pendingHostTools.get(event.id) !== token) {
        return;
      }
      this.#pendingHostTools.delete(event.id);
      this.client.sendResponse({
        type: "host_tool_result",
        id: event.id,
        isError: true,
        result: {
          content: [{ type: "text", text: "Host tool request failed." }],
          isError: true,
        },
      });
    }
  }

  /**
   * Delegates a host URI request to the bridge and sends its result back to the
   * CLI.
   *
   * @param event the host_uri_request frame to serve
   * @returns resolves once the result response is sent
   */
  async #serveHostUri(event: Extract<OmpEvent, { type: "host_uri_request" }>): Promise<void> {
    // Track this invocation separately so cancellation or a replacement invalidates its result.
    const token = Symbol();
    this.#pendingHostUris.set(event.id, token);
    try {
      // Read or write the URI, then reply only while this invocation owns the id.
      const result = await this.hostUris.handle({
        type: "host_uri_request",
        id: event.id,
        operation: event.operation,
        url: event.url,
        content: event.content,
      });
      if (this.#pendingHostUris.get(event.id) !== token) {
        return;
      }
      this.#pendingHostUris.delete(event.id);
      this.client.sendResponse(result);
    } catch {
      // A failed operation still needs an error reply unless cancellation already settled it.
      if (this.#pendingHostUris.get(event.id) !== token) {
        return;
      }
      this.#pendingHostUris.delete(event.id);
      this.client.sendResponse({
        type: "host_uri_result",
        id: event.id,
        isError: true,
        error: "Host URI request failed.",
      });
    }
  }

  /**
   * Translates a transcript event into the delta(s) the webview needs.
   *
   * @param event the transcript event that was just applied
   * @param appended whether the store appended an entry; `entriesAppended` is
   * only emitted when the event actually appended an entry, so adapter-dropped
   * messages never re-send the previous entry
   */
  #emitTranscriptDelta(event: TranscriptEvent, appended: boolean): void {
    // Token previews replace the streaming message in place.
    if (event.type === "message_start" || event.type === "message_update") {
      this.emit({ kind: "streamingMessage", value: this.transcript.streamingMessage });

      return;
    }

    // A finished message clears the preview and appends one entry.
    if (event.type === "message_end") {
      this.emit({ kind: "streamingMessage", value: this.transcript.streamingMessage });
      if (appended) {
        const entry = this.transcript.entries.at(-1)!;
        this.emit({ kind: "entriesAppended", entries: [entry] });

        // User-attributed skill invocations also become user rows in the transcript.
        if (
          entry.type === "message" &&
          entry.message.role === "user" &&
          !entry.message.synthetic &&
          (!("message" in event) ||
            !isRecord(event.message) ||
            event.message.attribution !== "agent") &&
          this.queue.hasPendingEchoes()
        ) {
          this.queue.noteUserRow();
        }
      }

      return;
    }

    // Tool lifecycle frames update the running-tool snapshot.
    this.emit({
      kind: "activeTools",
      value: Array.from(this.transcript.activeTools.values()),
    });
  }

  /**
   * Generates a session title from the first meaningful message, once per
   * unnamed session, when the CLI supports bare rename generation.
   *
   * @param appended whether the transcript frame appended a new entry
   */
  #maybeStartAutoTitle(appended: boolean): void {
    const sessionState = this.commands.sessionState;
    if (!appended || !sessionState) {
      return;
    }
    const sessionId = sessionState.sessionId;
    if (sessionState.sessionName || !supportsGeneratedRename(this.commands.availableCommands)) {
      return;
    }

    // Slash commands and low-signal input make poor titles.
    const text = userTextFromLastEntry(this.transcript.entries);
    if (!text || text.startsWith("/") || isLowSignalTitleInput(text)) {
      return;
    }

    // Spend one bounded attempt; a failure frees the claim for a later message.
    if (!this.commands.tryClaimAutoTitle(sessionId)) {
      return;
    }
    void this.queue
      .sendPrompt({ id: randomUUID(), type: "prompt", message: "/rename" })
      .catch((error) => {
        this.commands.releaseAutoTitle(sessionId);
        this.logger.warn(`auto-title request failed: ${errorMessage(error)}`);
      });
  }
}

/**
 * Names what a goal event changed. Most events only report more usage.
 *
 * @param previous the goal before the event, absent when the session had none
 * @param goal the goal in the event, absent without one
 * @returns the change to mark in the transcript, or undefined when there is none
 */
function goalChange(
  previous: Goal | undefined,
  goal: Goal | undefined,
): GoalMarkDetails["change"] | undefined {
  if (!goal) {
    return undefined;
  }

  // A goal that ended, and a new one or one that replaced another.
  if (goal.status === "complete" || goal.status === "dropped") {
    return previous && (goal.status === "complete" ? "completed" : "dropped");
  }
  if (previous?.id !== goal.id) {
    return goal.status === "active" ? "started" : undefined;
  }

  // The same goal with another status; a raised budget is confirmed by omp's own reply.
  if (previous.status === goal.status) {
    return undefined;
  }
  if (goal.status === "active") {
    return previous.status === "paused" ? "resumed" : undefined;
  }

  return goal.status === "paused" ? "paused" : "budgetReached";
}

/**
 * Rewrites omp's user-interrupt label on the dying turn's aborted assistant
 * message to the steer-takeover label. Only meaningful inside the steer
 * handoff window: a plain Stop-button abort
 * keeps omp's own label. Mutates the frame before the transcript store applies
 * it, so the stored entry and the emitted delta agree.
 *
 * @param event the transcript frame to relabel
 */
function relabelSteerAbortedAssistant(event: TranscriptEvent): void {
  const message = "message" in event ? event.message : undefined;
  if (
    !isRecord(message) ||
    message.role !== "assistant" ||
    message.stopReason !== "aborted" ||
    message.errorMessage !== USER_INTERRUPT_LABEL
  ) {
    return;
  }
  message.errorMessage = STEER_TAKEOVER_LABEL;
}

/**
 * omp marks a deliberate user abort with this label on the assistant message's
 * errorMessage.
 */
const USER_INTERRUPT_LABEL = "Interrupted by user";
