// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { titleTextFromSkillPrompt } from "@oh-my-pi/pi-coding-agent/session/transcript/skill-title-input";
import { randomUUID } from "node:crypto";
import type { EarlierHistory, ModeMark, NoticeDetails } from "../protocol/host-state";
import { isRecord } from "../protocol/json";
import type {
  AssistantContent,
  CompletedAssistantMessage,
  ImageContent,
  MessageEntry,
  OmpEvent,
  RpcDeltaMessageUpdateFrame,
  SessionEntry,
  StopReason,
  TextContent,
  UserMessage,
  WireMessage,
  WireUsage,
} from "../protocol/omp";
import { guidedGoalCommand } from "./guided-goal";

/**
 * A tool call that has started and not yet ended. `partialResult` only ever
 * reflects the most recent tool_execution_update — the final result lands
 * in the transcript entry tool_execution_end produces, never here.
 */
export interface ActiveTool {
  // CLI identifier that associates lifecycle events for this call.
  readonly toolCallId: string;
  // Registered tool name shown on the active card.
  readonly name: string;
  // Arguments passed when the tool call started.
  readonly args: unknown;
  // Most recent incremental result while the call is still running.
  readonly partialResult?: unknown;
}

/**
 * Tool execution and message-streaming events this store applies, derived
 * from the validated RPC event union. Message payloads remain unknown until
 * the store's adapter converts displayable messages into transcript entries.
 */
export type TranscriptEvent = Extract<
  OmpEvent,
  {
    type:
      | "message_start"
      | "message_update"
      | "message_end"
      | "tool_execution_start"
      | "tool_execution_update"
      | "tool_execution_end";
  }
>;

/**
 * Identifies the RPC projection whose update carries an increment, not a full message.
 * The way to discriminate them is by the fact that it has no "partial" object.
 * Full mode carries partial where it stores the "message so far...".
 * Delta doesn't carry it.
 *
 * @param event a transcript event from the CLI
 * @returns whether the event is a projected assistant update
 */
function isProjectedAssistantUpdate(event: TranscriptEvent): event is RpcDeltaMessageUpdateFrame {
  return (
    event.type === "message_update" &&
    typeof event.messageId === "string" &&
    isRecord(event.assistantMessageEvent) &&
    !("partial" in event.assistantMessageEvent)
  );
}

/**
 * Monotonic counter for synthetic rehydrated-entry ids (see toMessageEntry).
 */
let nextSyntheticId = 0;

/**
 * One message restored from history, together with the CLI entry id that owns
 * it. The id is what makes a rendered row addressable as a branch target;
 * live rows have none until omp persists them.
 */
export interface RehydratedEntry {
  // Persisted CLI entry id, absent for messages that never reached the session file.
  readonly entryId?: string;
  // Message the adapter converts into a display row.
  readonly message: unknown;
}

/**
 * True for a history entry carrying the CLI entry id alongside its message.
 *
 * @param value one rehydrated entry or a bare message
 * @returns whether the value is a hydrated entry
 */
function isRehydratedEntry(value: unknown): value is RehydratedEntry {
  return isRecord(value) && "message" in value;
}

/**
 * True for a loop or goal divider, which exists only here because omp never saves these rows.
 *
 * @param entry one transcript row
 * @returns whether the row is such a divider
 */
function isModeMark(entry: SessionEntry): boolean {
  return (
    entry.type === "custom_message" && (entry.customType === "loop" || entry.customType === "goal")
  );
}

/**
 * Wraps the WireMessage into a MessageEntry.
 * It adds some metadata around the WireMessage, mainly used by other components.
 *
 * @param message the rehydrated wire message
 * @param id the persisted CLI entry id, or a synthetic one when history has none
 * @returns a transcript entry for it
 */
function toMessageEntry(message: WireMessage, id = `page-${nextSyntheticId++}`): MessageEntry {
  return {
    type: "message",
    id,
    parentId: null,
    timestamp: new Date(message.timestamp).toISOString(),
    message,
  };
}

/** What a background job's frame gives the result of the call that started it. */
interface JobResult {
  readonly content: (TextContent | ImageContent)[];
  readonly details: unknown;
  readonly isError: boolean;
}

/**
 * Reads the result a background job's frame gives the call that started it.
 *
 * @param frame a live tool update frame, or a result with the same shape
 * @returns the output with whether the job ended, or undefined when the frame reports no job
 */
function readJobFrame(frame: unknown): { result: JobResult; isSettled: boolean } | undefined {
  // omp tags job frames with the job's state.
  if (!isRecord(frame) || !isRecord(frame.details) || !isRecord(frame.details.async)) {
    return undefined;
  }
  const state = frame.details.async.state;
  const isSettled = state === "completed" || state === "failed" || state === "cancelled";
  if (!isSettled && state !== "running") {
    return undefined;
  }

  // A cancelled job keeps the output it reached and is an error only when omp flagged one.
  const result = {
    content: Array.isArray(frame.content) ? (frame.content as (TextContent | ImageContent)[]) : [],
    details: frame.details,
    isError: state === "failed" || (state === "cancelled" && frame.isError === true),
  };

  return { result, isSettled };
}

/**
 * Reads the result a background job's last frame gives the call that started it.
 *
 * @param frame a live tool update frame, or the frame omp saved in a `job_result` entry
 * @returns the final content, details and error flag, or undefined while the job still runs
 */
export function settledJobResult(frame: unknown): JobResult | undefined {
  const job = readJobFrame(frame);

  return job?.isSettled ? job.result : undefined;
}

/**
 * Marks a call's background job as lost, because no running omp can report its end any more. omp
 * does not always save how a job ended, so a restored row may otherwise look busy forever.
 *
 * @param entry a transcript row
 * @returns the row with its job marked, or the row unchanged when it has no running job
 */
function withLostJob(entry: SessionEntry): SessionEntry {
  if (entry.type !== "message" || !hasRunningJob(entry.message)) {
    return entry;
  }
  const details = entry.message.details as { async: Record<string, unknown> };

  return {
    ...entry,
    message: {
      ...entry.message,
      details: { ...details, async: { ...details.async, state: "lost" } },
    },
  };
}

/**
 * Tells whether a message is the result of a call whose background job still ran. A Task goes by
 * its workers instead.
 *
 * @param message the displayed message
 * @returns true for such a result row
 */
function hasRunningJob(
  message: WireMessage,
): message is Extract<WireMessage, { role: "toolResult" }> {
  return (
    message.role === "toolResult" &&
    message.toolName !== "task" &&
    readJobFrame(message)?.isSettled === false
  );
}

/**
 * Preserves visible advisor batches alongside ordinary transcript messages.
 *
 * @param message the raw CLI message
 * @param id the persisted CLI entry id, or a synthetic one when history has none
 * @returns a displayable session entry, if the message is supported
 */
function transcriptEntryFromMessage(message: unknown, id?: string): SessionEntry | undefined {
  // omp delivers advisor notes as custom messages with structured batch details.
  if (isRecord(message) && message.role === "custom" && message.customType === "advisor") {
    if (message.display === false) {
      return undefined;
    }
    const timestamp = typeof message.timestamp === "number" ? message.timestamp : Date.now();

    return {
      type: "custom_message",
      id: id ?? `page-${nextSyntheticId++}`,
      parentId: null,
      timestamp: new Date(timestamp).toISOString(),
      customType: "advisor",
      content: isValidContent(message.content) ? message.content : "",
      details: message.details,
      display: true,
    };
  }

  // A compaction or branch summary becomes a card carrying its summary, so the reader can open what left the context.
  if (
    isRecord(message) &&
    (message.role === "compactionSummary" || message.role === "branchSummary")
  ) {
    const timestamp = typeof message.timestamp === "number" ? message.timestamp : Date.now();

    return {
      type: "custom_message",
      id: id ?? `page-${nextSyntheticId++}`,
      parentId: null,
      timestamp: new Date(timestamp).toISOString(),
      customType: "compaction",
      content: typeof message.summary === "string" ? message.summary : "",
      details: {
        method: message.role === "branchSummary" ? "branch" : message.method,
        tokensBefore: message.tokensBefore,
      },
      display: true,
    };
  }

  // Ordinary messages retain their existing wire adaptation.
  const wire = wireMessageFromAgentMessage(message);

  return wire ? toMessageEntry(wire, id) : undefined;
}

/**
 * This method takes care of properly wrapping a raw AgentMessage into a
 * WireMessage.
 * WireMessage is basically an AgentMessage with some additional fields applied
 * or defaults in place in case the raw AgentMessage is missing them.
 * The goal is to provide a stable, consistent message to the store.
 *
 * @param message the raw AgentMessage omp reported for one session entry
 * @returns the narrowed WireMessage, or undefined if the role is unknown
 */
function wireMessageFromAgentMessage(message: unknown): WireMessage | undefined {
  // Require a JSON object before reading message fields.
  if (!isRecord(message)) {
    return undefined;
  }

  // Default the timestamp to the current time when it is missing.
  const timestamp = typeof message.timestamp === "number" ? message.timestamp : Date.now();

  // Narrow by role, applying defaults for missing fields.
  switch (message.role) {
    case "user":
      // This is the case of a message that is sent by the user.
      // User-role messages usually come from the human, but can be synthetic
      // (generated by the application). For example, omp sends updates about
      // the main agent to an advisor (an AI reviewer) as user-role messages.
      // The advisor transcript recorder marks those messages as synthetic.
      return {
        role: "user",
        content: isValidContent(message.content) ? showGuidedGoal(message.content) : "",
        synthetic: typeof message.synthetic === "boolean" ? message.synthetic : undefined,
        timestamp,
      };
    case "developer":
      // Developer-role messages are still generated by the app, but are used
      // to automate the app flow in cases where it could be blocked. An example
      // is after a context compaction, where omp sends a developer message to
      // ask the tool to continue working.
      return {
        role: "developer",
        content: isValidContent(message.content) ? message.content : "",
        timestamp,
      };
    case "assistant": {
      // Assistant-role messages are generated by the LLM.
      // The content is always an array, where each entry defines the content
      // type (e.g. "thinking", "text", "image") and the content itself.
      const reply: CompletedAssistantMessage = {
        role: "assistant",
        content: Array.isArray(message.content) ? (message.content as AssistantContent[]) : [],
        model: typeof message.model === "string" ? message.model : "unknown",
        // usage defines the cost of this message only, not for the entire conversation so far.
        usage: isRecord(message.usage) ? asWireUsage(message.usage) : emptyUsage(),
        stopReason:
          typeof message.stopReason === "string" ? (message.stopReason as StopReason) : "stop",
        errorMessage: typeof message.errorMessage === "string" ? message.errorMessage : undefined,
        timestamp,
        ...(typeof message.completedAt === "number" ? { completedAt: message.completedAt } : {}),
      };

      return reply;
    }
    case "toolResult":
      // ToolResult-role messages are the wrappers around what a tool returned.
      // Even here the content is always an array, but the content is limited to
      // text or image only.
      return {
        role: "toolResult",
        toolCallId: typeof message.toolCallId === "string" ? message.toolCallId : "",
        toolName: typeof message.toolName === "string" ? message.toolName : "",
        content: Array.isArray(message.content)
          ? (message.content as (TextContent | ImageContent)[])
          : [],
        // details can contain arbitrary info, like the tool exit code.
        details: message.details,
        isError: typeof message.isError === "boolean" ? message.isError : false,
        timestamp,
      };
    case "custom": {
      // Show visible user-invoked skills as their invocation, and a /btw prompt sent to the
      // main agent as the user's own message. Other custom messages stay out of the transcript.

      // A /btw prompt carries the user's words, so it renders like any user message.
      if (message.customType === "btw-inject" && message.display !== false) {
        return {
          role: "user",
          content: isValidContent(message.content) ? message.content : "",
          timestamp,
        };
      }

      // Retrieve the skill invocation text.
      const skillInvocationText = titleTextFromSkillPrompt({
        role: message.role,
        customType: typeof message.customType === "string" ? message.customType : undefined,
        attribution: typeof message.attribution === "string" ? message.attribution : undefined,
        details: message.details,
      });

      // if the custom message is not a skill or is requested to not display, return undefined.
      if (!skillInvocationText || message.display === false) {
        return undefined;
      }

      // Attach any images to the skill invocation content.
      const images = Array.isArray(message.content)
        ? message.content.filter((part) => isImagePart(part))
        : [];
      const content: UserMessage["content"] =
        images.length > 0
          ? [{ type: "text", text: skillInvocationText } as TextContent, ...images]
          : skillInvocationText;

      // Render the skill invocation as a user message.
      return { role: "user", content, timestamp };
    }
    default:
      return undefined;
  }
}

/**
 * True for a content part carrying an image.
 *
 * @param part one raw content part
 * @returns true when the part is an image block
 */
function isImagePart(part: unknown): part is ImageContent {
  return isRecord(part) && part.type === "image";
}

/**
 * Zeroed usage placeholder for assistant messages that carry none.
 *
 * @returns a WireUsage with all counters at zero
 */
function emptyUsage(): WireUsage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { total: 0 },
  };
}

/**
 * Reinterprets a raw usage object as the wire shape the view reads.
 *
 * @param usage the raw usage object from the CLI
 * @returns the same object typed as wire usage
 */
function asWireUsage(usage: Record<string, unknown>): WireUsage {
  // The CLI's own report is passed through unchanged; only the type is narrowed.
  return usage as unknown as WireUsage;
}

/**
 * True when content is a plain string or an array of text/image parts.
 *
 * @param value the content value to test
 * @returns true if value is valid user/developer message content
 */
function isValidContent(value: unknown): value is string | (TextContent | ImageContent)[] {
  return typeof value === "string" || Array.isArray(value);
}

/**
 * Shows a `/guided-goal` interview as the command the user typed.
 *
 * @param content the content of a user message
 * @returns the content, with omp's interview instructions replaced by the command
 */
function showGuidedGoal(content: UserMessage["content"]): UserMessage["content"] {
  return typeof content === "string"
    ? guidedGoalCommand(content)
    : content.map((part) =>
        part.type === "text" ? { ...part, text: guidedGoalCommand(part.text) } : part,
      );
}

/**
 * Joins the text of a message's content, which is a string or a list of parts.
 *
 * @param content the raw message content
 * @returns the text parts joined with newlines
 */
export function textOf(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }

  return content
    .flatMap((part) =>
      isRecord(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : [],
    )
    .join("\n");
}

/**
 * Stores the current session transcript, active tool calls, and in-progress
 * assistant preview.
 */
export class TranscriptStore {
  /** All entries currently displayed for the session. */
  entries: SessionEntry[] = [];

  /**
   * Displayed user entries omp persisted as user messages, which are the only
   * rows a new session can be branched from. Live or restored synthetic rows
   * are absent, so the view never offers an operation the CLI would refuse.
   */
  branchableEntryIds = new Set<string>();

  /**
   * Whether the reader asked to see the history a compaction or handoff replaced.
   * It belongs to the session on screen, so leaving the session resets it.
   */
  historyExpanded = false;

  /**
   * State of the control for that history in the loaded transcript, or undefined
   * when nothing is hidden or the user turned collapsing off.
   */
  earlierHistory: EarlierHistory | undefined;

  // Saved CLI identities stay separate from the stable display identities.
  readonly #persistedUserIds = new Map<string, string>();
  // Only raw user messages accept CLI branch targets; custom skill rows do not.
  readonly #userMessageIds = new Set<string>();

  // Mode dividers keyed by the time of the saved row they follow. omp never saves them, so a rebuild puts them back.
  // shortcut: a divider without a saved row before it goes on a rebuild, upgrade when omp saves mode changes
  readonly #modeMarks = new Map<string, SessionEntry[]>();

  /**
   * Calls started but not yet ended, keyed by toolCallId.
   */
  readonly activeTools = new Map<string, ActiveTool>();

  /**
   * Calls that ended and still wait for their result row, keyed by toolCallId. omp holds a result
   * back until every earlier parallel call has one, so a background job can settle in that gap; the
   * value is the job's last frame once it did, and the row takes it when it is written.
   */
  readonly #awaitingResult = new Map<string, unknown>();

  /**
   * Calls whose result row was written, shown or hidden by a compaction. Their later updates only
   * report a background job, so they never make the call active again.
   */
  readonly #returnedCalls = new Set<string>();

  /**
   * Latest result of each background job this omp process was seen running, keyed by toolCallId,
   * also while a compaction hides its row. omp saves only the launch output until a job ends, and
   * not always how it ended, so a rebuild takes the newer result from here. Any other running job
   * in the history belongs to a process that is gone.
   */
  readonly #jobs = new Map<string, { result: JobResult; isSettled: boolean }>();

  /**
   * Skills in the model's context, keyed by name, holding the latest loaded content.
   * Insertion order is first-load order; replacing a value keeps its position.
   */
  readonly skills = new Map<string, string>();

  /**
   * The message currently streaming, if any.
   * It is used to keep track of the incremental streamed message.
   * It is just a preview, not what is eventually stored in the transcript list.
   */
  streamingMessage: WireMessage | undefined;

  /**
   * Assistant content keyed by its protocol index while a delta stream is open.
   * This map is used to generate the streaming message from the list of delta
   * messages that the extension receives from the CLI.
   * We use a map instead of an array to avoid holes in the final array.
   */
  readonly #streamingAssistantContent = new Map<number, AssistantContent>();

  /**
   * Replaces the transcript with a freshly rehydrated page, e.g. on
   * session switch or restart. Messages that don't adapt cleanly are
   * skipped rather than aborting the whole rehydration. Accepted messages,
   * including compaction markers, retain their supplied order.
   *
   * @param messages the rehydrated entries, each with its persisted CLI entry id when it has one
   * @param earlierHistory state of the control for history before the last compaction
   * @param keepNoticesSince when set, notices added at or after this time stay at the end,
   * because omp never saves them and they would otherwise vanish with the old rows
   * @param contextStart index in `messages` where the model's context begins; skills loaded earlier are not counted
   */
  rehydrate(
    messages: readonly (unknown | RehydratedEntry)[],
    earlierHistory?: EarlierHistory,
    keepNoticesSince?: number,
    contextStart = 0,
  ): void {
    // Collect the recent notices before the old rows are dropped.
    const notices =
      keepNoticesSince === undefined
        ? []
        : this.entries.filter(
            (entry) =>
              entry.type === "custom_message" &&
              entry.customType === "notice" &&
              Date.parse(entry.timestamp) >= keepNoticesSince,
          );

    // A compaction can drop the row before the newest mode dividers, which still belong at the end.
    const trailingMarks =
      keepNoticesSince === undefined
        ? []
        : this.entries.slice(this.#lastSavedIndex() + 1).filter(isModeMark);

    this.entries = [];
    this.earlierHistory = earlierHistory;
    this.branchableEntryIds = new Set();
    this.#persistedUserIds.clear();
    this.#userMessageIds.clear();
    this.skills.clear();
    this.activeTools.clear();
    this.#awaitingResult.clear();
    this.#returnedCalls.clear();
    this.streamingMessage = undefined;
    this.#streamingAssistantContent.clear();

    // Repopulate the entries list, keeping the persisted id when history supplied one.
    for (const [index, raw] of messages.entries()) {
      const hydrated = isRehydratedEntry(raw) ? raw : { message: raw };
      this.noteReturnedCalls([hydrated.message]);

      // Only messages the model still sees can have loaded a skill into its context.
      if (index >= contextStart) {
        this.#trackSkill(hydrated.message);
      }

      const restored = transcriptEntryFromMessage(hydrated.message, hydrated.entryId);
      if (!restored) {
        continue;
      }

      // A job saved as running takes the latest result seen here; one nobody saw running is lost.
      let entry = restored;
      if (restored.type === "message" && hasRunningJob(restored.message)) {
        const job = this.#jobs.get(restored.message.toolCallId);
        entry = job
          ? ({ ...restored, message: { ...restored.message, ...job.result } } as MessageEntry)
          : withLostJob(restored);
      }

      // The mode dividers behind this row come back with it, once even when rows share a time.
      this.entries.push(entry);
      const marks = this.#modeMarks.get(entry.timestamp);
      if (marks && !this.entries.includes(marks[0]!)) {
        this.entries.push(...marks);
      }

      // Only a persisted user message is a branch target.
      if (isRecord(hydrated.message) && hydrated.message.role === "user") {
        this.#userMessageIds.add(entry.id);
        if (hydrated.entryId) {
          this.branchableEntryIds.add(entry.id);
          this.#persistedUserIds.set(entry.id, hydrated.entryId);
        }
      }
    }

    // Put the newest dividers and the kept notices back after the rebuilt history.
    this.entries.push(...trailingMarks.filter((mark) => !this.entries.includes(mark)), ...notices);
  }

  /**
   * Records a skill that a raw CLI message loaded into the model's context:
   * a successful read of a SKILL.md file, or a skill-prompt custom message.
   *
   * @param message the raw CLI message
   */
  #trackSkill(message: unknown): void {
    if (!isRecord(message) || !isRecord(message.details)) {
      return;
    }
    const { details } = message;

    // A skill read: the resolved file is SKILL.md and its folder names the skill.
    if (message.role === "toolResult") {
      if (message.toolName !== "read" || message.isError === true) {
        return;
      }
      const segments =
        typeof details.resolvedPath === "string" ? details.resolvedPath.split(/[/\\]/) : [];
      const name = segments.at(-2);
      // shortcut: the name is the skill folder, which differs from a renamed or namespaced skill's name, upgrade when such skills show up
      if (segments.at(-1) === "SKILL.md" && name) {
        this.skills.set(name, textOf(message.content));
      }

      return;
    }

    // A skill prompt carries its own name.
    if (
      message.role === "custom" &&
      message.customType === "skill-prompt" &&
      typeof details.name === "string" &&
      details.name !== ""
    ) {
      this.skills.set(details.name, textOf(message.content));
    }
  }

  /**
   * Reports whether a displayed user message still lacks the CLI's persisted id,
   * which a message sent in the current session does until omp writes it.
   *
   * @returns true when adopting the CLI's ids would make more rows branchable
   */
  needsPersistedUserIds(): boolean {
    return this.entries.some(
      (entry) => this.#userMessageIds.has(entry.id) && !this.branchableEntryIds.has(entry.id),
    );
  }

  /**
   * Associates the CLI's persisted ids with displayed user messages, so a message
   * becomes a branch target without changing its display identity.
   *
   * Ids are matched positionally against the active path, never by text; when the
   * counts disagree the transcript is left alone and branching waits for the next
   * history load rather than pointing a row at the wrong entry.
   *
   * @param entryIds persisted user entry ids on the active path, oldest first
   * @returns whether the ids were adopted
   */
  adoptPersistedUserIds(entryIds: readonly string[]): boolean {
    const userEntries = this.entries.filter((entry) => this.#userMessageIds.has(entry.id));
    if (userEntries.length !== entryIds.length) {
      return false;
    }

    for (const [index, entry] of userEntries.entries()) {
      this.#persistedUserIds.set(entry.id, entryIds[index]!);
    }
    this.branchableEntryIds = new Set(this.#persistedUserIds.keys());

    return true;
  }

  /**
   * Resolves a displayed branch target to the saved CLI message.
   *
   * @param displayId stable identity of the selected transcript row
   * @returns the persisted CLI entry id, or undefined when the row is not branchable
   */
  persistedUserId(displayId: string): string | undefined {
    return this.#persistedUserIds.get(displayId);
  }

  /**
   * Appends a notice the extension shows outside the conversation, such as a
   * slash command's reply, and returns it for the caller to publish.
   *
   * @param text the notice to show
   * @param details what produced the notice, which picks its card
   * @returns the appended entry
   */
  appendNotice(text: string, details: NoticeDetails): SessionEntry {
    const entry: SessionEntry = {
      type: "custom_message",
      id: `notice-${randomUUID()}`,
      parentId: null,
      timestamp: new Date().toISOString(),
      customType: "notice",
      content: text,
      details,
      display: true,
    };
    this.entries.push(entry);

    return entry;
  }

  /**
   * Appends a divider that marks a change of the loop or the goal, and returns it for the caller to publish.
   *
   * @param change the mode and what changed about it
   * @returns the appended entry
   */
  appendModeMark({ customType, details }: ModeMark): SessionEntry {
    const mark: SessionEntry = {
      type: "custom_message",
      id: `${customType}-${randomUUID()}`,
      parentId: null,
      timestamp: new Date().toISOString(),
      customType,
      content: "",
      details,
      display: true,
    };

    // Remember which saved row it follows, so a rebuild can put it back there.
    const anchor = this.entries[this.#lastSavedIndex()]?.timestamp;
    if (anchor !== undefined) {
      this.#modeMarks.set(anchor, [...(this.#modeMarks.get(anchor) ?? []), mark]);
    }
    this.entries.push(mark);

    return mark;
  }

  /**
   * Forgets the mode dividers when another conversation or path replaces this one,
   * so a later return to the same rows does not bring them back.
   */
  clearModeMarks(): void {
    this.#modeMarks.clear();
  }

  /**
   * Finds the newest row that omp saves, past the notices and mode dividers added here.
   *
   * @returns its index, or -1 when there is none
   */
  #lastSavedIndex(): number {
    return this.entries.findLastIndex(
      (entry) =>
        !isModeMark(entry) && !(entry.type === "custom_message" && entry.customType === "notice"),
    );
  }

  /**
   * Settles unfinished previews and tools as interrupted without discarding their output.
   *
   * @param reason the interruption message shown with unfinished work
   * @returns the transcript entries appended for interrupted work
   */
  interrupt(reason: string): readonly SessionEntry[] {
    const appended: SessionEntry[] = [];
    const message = this.streamingMessage;

    // Preserve the displayed assistant text without inventing a successful completion.
    if (message) {
      appended.push(
        toMessageEntry(
          message.role === "assistant"
            ? { ...message, stopReason: "error", errorMessage: reason }
            : message,
        ),
      );
    }
    this.streamingMessage = undefined;
    this.#streamingAssistantContent.clear();

    // Keep partial tool output and use ordinary error results to retire running cards.
    for (const tool of this.activeTools.values()) {
      const partial = isRecord(tool.partialResult) ? tool.partialResult : undefined;
      const content: (TextContent | ImageContent)[] = Array.isArray(partial?.content)
        ? (partial.content as (TextContent | ImageContent)[])
        : typeof tool.partialResult === "string"
          ? [{ type: "text", text: tool.partialResult }]
          : [];
      appended.push(
        toMessageEntry({
          role: "toolResult",
          toolCallId: tool.toolCallId,
          toolName: tool.name,
          content: [...content, { type: "text", text: reason }],
          details: partial?.details,
          isError: true,
          timestamp: Date.now(),
        }),
      );
    }
    this.activeTools.clear();
    this.entries.push(...appended);

    return appended;
  }

  /**
   * Forgets the background jobs of a session that was left. omp cancels them, and another session
   * may reuse their tool-call ids.
   */
  forgetJobs(): void {
    this.#jobs.clear();
  }

  /**
   * Gives up on the background jobs seen running, because the process that ran them is gone.
   *
   * @returns the rows that changed
   */
  loseJobs(): readonly SessionEntry[] {
    const lost: SessionEntry[] = [];
    for (const [toolCallId, job] of this.#jobs) {
      // A job that ended keeps its result.
      if (job.isSettled) {
        continue;
      }
      this.#jobs.delete(toolCallId);
      const index = this.#resultIndex(toolCallId);
      const entry = this.entries[index];

      // A Task's row and one with a saved end stay as they are.
      const updated = entry && withLostJob(entry);
      if (updated && updated !== entry) {
        this.entries[index] = updated;
        lost.push(updated);
      }
    }

    return lost;
  }

  /**
   * Discards the in-progress message preview without creating a transcript entry.
   */
  discardStreamingMessage(): void {
    // Clear the visible preview and its accumulated delta blocks together.
    this.streamingMessage = undefined;
    this.#streamingAssistantContent.clear();
  }

  /**
   * Shows the output of a background job on the call that started it and returned: what
   * arrived so far while the job runs, and its final result once it ends. A call without a
   * row keeps the output until its row shows.
   *
   * @param toolCallId the call that started the job
   * @param frame the job's latest frame
   * @returns the replaced result entry, or undefined when the frame changes nothing on screen
   */
  updateJob(toolCallId: string, frame: unknown): MessageEntry | undefined {
    // A late running frame never reopens an ended job, not even one whose row is hidden.
    const job = readJobFrame(frame);
    if (!job || (!job.isSettled && this.#jobs.get(toolCallId)?.isSettled)) {
      return undefined;
    }

    // Without a row there is nothing to redraw yet.
    const index = this.#resultIndex(toolCallId);
    if (index < 0) {
      this.#jobs.set(toolCallId, job);

      return undefined;
    }

    // The row can hold a saved end not seen here, and a Task shows its workers instead of output.
    const previous = this.entries[index] as MessageEntry;
    if (
      !job.isSettled &&
      (settledJobResult(previous.message) ||
        (previous.message.role === "toolResult" && previous.message.toolName === "task"))
    ) {
      return undefined;
    }

    // Replace the row in place and keep its id, so the card paired with it updates.
    const entry: MessageEntry = {
      ...previous,
      message: { ...previous.message, ...job.result } as WireMessage,
    };
    this.entries[index] = entry;
    this.#jobs.set(toolCallId, job);

    return entry;
  }

  /**
   * Finds the result row of a call that already returned.
   *
   * @param toolCallId the call to look up
   * @returns the row's index in the entries, or -1 when the call has no result yet
   */
  #resultIndex(toolCallId: string): number {
    return this.entries.findLastIndex(
      (entry) =>
        entry.type === "message" &&
        entry.message.role === "toolResult" &&
        entry.message.toolCallId === toolCallId,
    );
  }

  /**
   * Records the calls that returned in messages the transcript does not show, such as history a
   * compaction collapsed, so their background jobs cannot revive them.
   *
   * @param messages raw CLI messages; only tool results count
   */
  noteReturnedCalls(messages: readonly unknown[]): void {
    for (const message of messages) {
      if (
        isRecord(message) &&
        message.role === "toolResult" &&
        typeof message.toolCallId === "string"
      ) {
        this.#returnedCalls.add(message.toolCallId);
      }
    }
  }

  /**
   * Reports whether a call already returned, or ended and waits for its result row, so its
   * updates come from a background job and not from the running call.
   *
   * @param toolCallId the call to check
   * @returns true when the call is no longer running
   */
  isReturnedCall(toolCallId: string): boolean {
    return (
      !this.activeTools.has(toolCallId) &&
      (this.#awaitingResult.has(toolCallId) || this.#returnedCalls.has(toolCallId))
    );
  }

  /**
   * Applies one decoded agent event to entries, the streaming message, or
   * the active-tool map; unknown message shapes are ignored.
   *
   * @param event the decoded agent event
   * @returns whether the event appended a transcript entry (only `message_end`
   * with an adapter-accepted message can)
   */
  apply(event: TranscriptEvent): boolean {
    switch (event.type) {
      // Full updates replace the preview; projected updates contain only the increment.
      case "message_start":
      case "message_update": {
        // Check if is a delta mode message. If so append it to the streaming
        // assistant content mex.
        if (isProjectedAssistantUpdate(event)) {
          this.#applyProjectedAssistantUpdate(event);

          return false;
        }

        // Cast the raw message to a wire message.
        // Applies to "message_start" and "message_update" in full mode.
        const wire = wireMessageFromAgentMessage(event.message);
        if (wire?.role === "assistant") {
          this.#setStreamingAssistantMessage(wire);
        } else if (wire && this.streamingMessage?.role !== "assistant") {
          this.streamingMessage = wire;
        }

        return false;
      }
      // It defines the end of the current streamed message.
      // It contains the final message content, indeed you can see that we don't
      // store in the entries the streaming message, but whatever the end message
      // carried.
      case "message_end": {
        this.#trackSkill(event.message);
        const entry = transcriptEntryFromMessage(event.message);
        // A result row takes the settled job frame stashed for its call, and marks the call returned.
        if (entry?.type === "message" && entry.message.role === "toolResult") {
          const settled = settledJobResult(this.#awaitingResult.get(entry.message.toolCallId));
          this.#awaitingResult.delete(entry.message.toolCallId);
          this.#returnedCalls.add(entry.message.toolCallId);
          if (settled) {
            Object.assign(entry.message, settled);
          }

          // A running job may have reported since the launch; from here on its result is kept.
          if (hasRunningJob(entry.message)) {
            Object.assign(entry.message, this.#jobs.get(entry.message.toolCallId)?.result);
          }
          const job = readJobFrame(entry.message);
          if (job) {
            this.#jobs.set(entry.message.toolCallId, job);
          }
        }
        const before = this.entries.length;
        if (entry) {
          this.entries.push(entry);
          // Retain the raw role before custom skill messages become user-shaped rows.
          if (isRecord(event.message) && event.message.role === "user") {
            this.#userMessageIds.add(entry.id);
          }
        }

        // Preserve an unfinished assistant preview across nested non-assistant deliveries.
        if (
          this.streamingMessage?.role !== "assistant" ||
          (isRecord(event.message) && event.message.role === "assistant")
        ) {
          this.streamingMessage = undefined;
          this.#streamingAssistantContent.clear();
        }
        return this.entries.length > before;
      }
      // Add the just called tool to the pool of active tools
      // Store some metadata together with the ID, like the toolName and
      // the args used to call it.
      case "tool_execution_start":
        this.activeTools.set(event.toolCallId, {
          toolCallId: event.toolCallId,
          name: event.toolName,
          args: event.args,
        });

        return false;
      // Replace the active tool metadata with the update details.
      // Note that the update carries also the partial results field, containing
      // what the tool has produced so far.
      case "tool_execution_update": {
        // A returned call only reports its background job; that never makes it active again.
        if (this.isReturnedCall(event.toolCallId)) {
          if (this.#awaitingResult.has(event.toolCallId) && settledJobResult(event.partialResult)) {
            this.#awaitingResult.set(event.toolCallId, event.partialResult);
          }

          return false;
        }
        this.activeTools.set(event.toolCallId, {
          toolCallId: event.toolCallId,
          name: event.toolName,
          args: event.args,
          partialResult: event.partialResult,
        });

        return false;
      }
      // Remove the tool from the list of the active ones.
      case "tool_execution_end": {
        // The call waits for its result row; a job that already settled keeps its last frame for it.
        const frame = this.activeTools.get(event.toolCallId)?.partialResult;
        this.#awaitingResult.set(event.toolCallId, settledJobResult(frame) ? frame : undefined);
        this.activeTools.delete(event.toolCallId);

        return false;
      }
    }
  }

  /**
   * Seeds the indexed delta state from a full assistant message.
   *
   * @param message the full assistant preview
   */
  #setStreamingAssistantMessage(message: Extract<WireMessage, { role: "assistant" }>): void {
    // Full messages reset every index before the next delta increment arrives.
    this.#streamingAssistantContent.clear();
    for (const [index, content] of message.content.entries()) {
      this.#streamingAssistantContent.set(index, content);
    }

    this.streamingMessage = message;
  }

  /**
   * Applies one projected assistant update to the in-progress message.
   *
   * @param event the delta-only assistant message update
   */
  #applyProjectedAssistantUpdate(event: RpcDeltaMessageUpdateFrame): void {
    // Ignore increments that do not belong to a live assistant preview.
    const message = this.streamingMessage;
    if (!message || message.role !== "assistant") {
      return;
    }

    // Terminal events carry a full authoritative assistant message.
    const assistantEvent = event.assistantMessageEvent;
    if (this.#applyProjectedTerminalUpdate(assistantEvent)) {
      return;
    }

    // Content events modify one block of the existing preview.
    this.#applyProjectedContentUpdate(message, assistantEvent);
  }

  /**
   * Replaces the streaming preview from a projected terminal event.
   *
   * @param event the projected assistant event to inspect
   * @returns whether the event was terminal
   */
  #applyProjectedTerminalUpdate(
    event: RpcDeltaMessageUpdateFrame["assistantMessageEvent"],
  ): boolean {
    // Only terminal events carry a complete replacement message.
    if (event.type !== "done" && event.type !== "error") {
      return false;
    }

    // Adapt the authoritative terminal payload through the regular message boundary.
    const wire = wireMessageFromAgentMessage(event.type === "done" ? event.message : event.error);
    if (wire?.role === "assistant") {
      this.#setStreamingAssistantMessage(wire);
    }

    return true;
  }

  /**
   * Applies one projected content event to an assistant preview.
   *
   * @param message the assistant preview to update
   * @param event the projected content event
   */
  #applyProjectedContentUpdate(
    message: Extract<WireMessage, { role: "assistant" }>,
    event: RpcDeltaMessageUpdateFrame["assistantMessageEvent"],
  ): void {
    // A provider restart discards the previous attempt's preview.
    if (event.type === "start") {
      this.#setStreamingAssistantMessage({ ...message, content: [] });

      return;
    }

    // Tool identity exists only at toolcall_end in the current delta protocol.
    if (
      event.type === "toolcall_start" ||
      event.type === "toolcall_delta" ||
      event.contentIndex === undefined
    ) {
      return;
    }

    // Read and replace the targeted block by its stable protocol index.
    const contentIndex = event.contentIndex;
    const current = this.#streamingAssistantContent.get(contentIndex);
    switch (event.type) {
      case "text_start":
        this.#streamingAssistantContent.set(contentIndex, { type: "text", text: "" });
        break;
      case "text_delta":
        if (current?.type !== "text") {
          return;
        }
        this.#streamingAssistantContent.set(contentIndex, {
          ...current,
          text: current.text + event.delta,
        });
        break;
      case "text_end":
        this.#streamingAssistantContent.set(contentIndex, { type: "text", text: event.content });
        break;
      case "thinking_start":
        this.#streamingAssistantContent.set(contentIndex, { type: "thinking", thinking: "" });
        break;
      case "thinking_delta":
        if (current?.type !== "thinking") {
          return;
        }
        this.#streamingAssistantContent.set(contentIndex, {
          ...current,
          thinking: current.thinking + event.delta,
        });
        break;
      case "thinking_end":
        this.#streamingAssistantContent.set(contentIndex, {
          type: "thinking",
          thinking: event.content,
        });
        break;
      case "image_end": {
        // pi-wire's public AssistantContent omits provider-streamed image blocks.
        const image = event.content as unknown as AssistantContent;
        this.#streamingAssistantContent.set(contentIndex, image);
        break;
      }
      case "toolcall_end":
        this.#streamingAssistantContent.set(contentIndex, event.toolCall);
        break;
    }

    // Publish only populated blocks, in protocol order, so webview arrays stay dense.
    const content = Array.from(this.#streamingAssistantContent.entries())
      .sort(([left], [right]) => left - right)
      .map(([, block]) => block);
    this.streamingMessage = { ...message, content };
  }
}
