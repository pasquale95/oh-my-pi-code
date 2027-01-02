// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { LoggerPort } from "../ports/platform";
import type { NotifierPort } from "../ports/ui";
import { errorMessage } from "../protocol/errors";
import type { HostDelta, SubagentView } from "../protocol/host-state";
import { isRecord } from "../protocol/json";
import type { OmpEvent, RpcSessionState } from "../protocol/omp";
import { parseTodoPhases } from "../protocol/todo";
import type { OmpClient } from "../rpc/client";
import { decodeOmpEvent } from "../rpc/events";
import type { SubagentStore } from "./subagent-store";
import { savedJobFrames, toDisplayMessage, withJobResult } from "./transcript-hydrator";
import { TranscriptStore, type RehydratedEntry, type TranscriptEvent } from "./transcript-store";

/**
 * Extension of every session transcript file.
 */
const TRANSCRIPT_EXTENSION = ".jsonl";

/**
 * Custom entry type omp writes when a plan changes without a direct Todo call,
 * for example from an eval cell. omp's types do not declare it.
 */
const PLAN_EDIT_CUSTOM_TYPE = "user_todo_edit";

/**
 * Finds the transcript file of a subagent from the file of the transcript that spawned it.
 *
 * omp writes a subagent's transcript into a folder named after its parent's file,
 * as `<parent file without ".jsonl">/<id>.jsonl`, at every nesting level.
 *
 * @param parentFile transcript file of the main session or of the parent subagent
 * @param id registry id of the subagent
 * @returns the subagent's transcript path, or undefined when the id could reach outside that folder
 */
export function subagentTranscriptPath(parentFile: string, id: string): string | undefined {
  // An id names one file in the parent's folder; anything that could walk elsewhere is refused.
  if (!parentFile.endsWith(TRANSCRIPT_EXTENSION) || !id || /[/\\]|\.\./.test(id)) {
    return undefined;
  }
  const folder = parentFile.slice(0, -TRANSCRIPT_EXTENSION.length);
  const path = join(folder, `${id}${TRANSCRIPT_EXTENSION}`);

  return resolve(path).startsWith(resolve(folder) + sep) ? path : undefined;
}

/**
 * Reads every entry of a transcript file.
 *
 * @param file the transcript file
 * @returns the parsed entries in file order, or undefined when the file cannot be read
 */
async function readTranscriptEntries(file: string): Promise<Record<string, unknown>[] | undefined> {
  // A missing file means the subagent has no transcript to show, which is not an error.
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return undefined;
  }

  // omp may be writing the last line right now, so a line that does not parse is skipped.
  const entries: Record<string, unknown>[] = [];
  for (const line of text.split("\n")) {
    try {
      const entry: unknown = line.trim() ? JSON.parse(line) : undefined;
      if (isRecord(entry)) {
        entries.push(entry);
      }
    } catch {
      continue;
    }
  }

  return entries;
}

/**
 * Finds a subagent's current plan in its file: the newest successful Todo
 * result or saved plan edit, whichever came last.
 *
 * @param entries the entries of the file, oldest first
 * @returns the latest valid plan, or undefined when the file has none
 */
function latestTodoPhases(
  entries: readonly Record<string, unknown>[],
): RpcSessionState["todoPhases"] | undefined {
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]!;
    const message = entry.message;
    const phases =
      entry.type === "custom" && entry.customType === PLAN_EDIT_CUSTOM_TYPE
        ? parseTodoPhases(entry.data)
        : entry.type === "message" &&
            isRecord(message) &&
            message.role === "toolResult" &&
            message.toolName === "todo" &&
            !message.isError
          ? parseTodoPhases(message.details)
          : undefined;
    if (phases) {
      return phases;
    }
  }

  return undefined;
}

/**
 * Identifies one message so the copy read from the file and the copy a live
 * event delivers are recognised as the same message.
 *
 * omp persists the very message object it reports in `message_end`, so the
 * role and timestamp match; tool results carry their call id and messages
 * from other agents carry their own id.
 *
 * @param message a raw message from the file or from an event
 * @returns the identity, or undefined when the message carries none
 */
function messageKey(message: unknown): string | undefined {
  if (!isRecord(message)) {
    return undefined;
  }
  if (message.role === "toolResult" && typeof message.toolCallId === "string") {
    return `toolResult:${message.toolCallId}`;
  }
  if (
    message.role === "custom" &&
    isRecord(message.details) &&
    typeof message.details.id === "string"
  ) {
    return `custom:${String(message.customType)}:${message.details.id}`;
  }

  return typeof message.role === "string" && typeof message.timestamp === "number"
    ? `${message.role}:${message.timestamp}`
    : undefined;
}

/**
 * True for the agent events that change a transcript.
 *
 * @param event a decoded agent event
 * @returns whether the transcript store applies the event
 */
function isTranscriptEvent(event: OmpEvent): event is TranscriptEvent {
  return [
    "message_start",
    "message_update",
    "message_end",
    "tool_execution_start",
    "tool_execution_update",
    "tool_execution_end",
  ].includes(event.type);
}

/**
 * One open level of the subagent view.
 */
interface ViewLevel {
  // Registry id of the subagent.
  readonly id: string;
  // Its transcript file, or undefined when no safe path exists.
  readonly file: string | undefined;
}

/**
 * Owns the subagent transcript shown in place of the main one: which
 * subagents are open, the transcript of the one on screen read from its file,
 * and the live events that extend it while it runs.
 *
 * The file is always the source of history. While the subagent runs, the CLI's
 * events are subscribed before the file is read and held until it is applied,
 * and a message that reaches both the file and an event is shown once.
 */
export class SubagentViewer {
  #levels: ViewLevel[] = [];
  // Path published with the transcript; during a load it still names the view on screen.
  #shownPath: readonly string[] = [];
  // Counts the session changes omp accepted, so a click from an earlier conversation is refused.
  #revision = 0;
  // Transcript of the subagent on screen.
  #transcript = new TranscriptStore();
  // One transcript per opened subagent, so each remembers its own background jobs.
  #transcripts = new Map<string, TranscriptStore>();
  #available = false;
  #senders: Record<string, string> = {};
  // Identities of the messages already shown, so an event cannot add one twice.
  #shownKeys = new Set<string>();
  // Events held while the file is read; undefined when events apply directly.
  #heldEvents: (TranscriptEvent | Extract<OmpEvent, { type: "todo_updated" }>)[] | undefined;
  // Counts loads, so a slow read never replaces a newer view.
  #loadGeneration = 0;
  // Subscription level omp has confirmed; it changes only once omp accepted the change.
  #isSubscribed = false;
  // Subscription level the view needs now; the latest wish wins over earlier ones.
  #wantsEvents = false;
  // Subscription changes run one after another, so an older reply never overrides a newer one.
  #subscription: Promise<void> = Promise.resolve();
  // The plan of the subagent on screen, empty when it has none.
  #todoPhases: RpcSessionState["todoPhases"] = [];
  // Messages the subagent on screen has not taken yet, as omp last reported them.
  #queue: readonly string[] = [];
  // Queue reported while a load runs, published with the view the load publishes.
  #heldQueue: readonly string[] = [];

  /**
   * Creates a subagent viewer.
   *
   * @param client sends subscription, steering and cancel commands
   * @param subagents the worker registry, for status and nested workers
   * @param mainFile reports the transcript file of the main session
   * @param isInactive reports whether the connection can no longer take commands
   * @param isChangingSession reports whether a session change is running, which holds every open
   * @param isDisposed reports whether the owning controller was disposed, which silences pop-ups
   * @param notifier tells the user about messages and stops that did not reach a subagent
   * @param emit publishes view deltas
   * @param logger records ignored frames
   */
  constructor(
    private readonly client: OmpClient,
    private readonly subagents: SubagentStore,
    private readonly mainFile: () => string | undefined,
    private readonly isInactive: () => boolean,
    private readonly isChangingSession: () => boolean,
    private readonly isDisposed: () => boolean,
    private readonly notifier: NotifierPort,
    private readonly emit: (delta: HostDelta) => void,
    private readonly logger: LoggerPort,
  ) {}

  /**
   * Returns the view for a (re)attaching webview: the last path published with its
   * transcript, so a reload during a load never pairs a new path with old entries.
   *
   * @returns the open view, or undefined when the main transcript is shown
   */
  snapshot(): SubagentView | undefined {
    if (this.#shownPath.length === 0) {
      return undefined;
    }

    return {
      path: this.#shownPath,
      available: this.#available,
      entries: this.#transcript.entries,
      streamingMessage: this.#transcript.streamingMessage,
      activeTools: Array.from(this.#transcript.activeTools.values()),
      senders: this.#senders,
      ...(this.#transcript.skills.size > 0 ? { skills: [...this.#transcript.skills.keys()] } : {}),
      ...(this.#todoPhases.length > 0 ? { todoPhases: this.#todoPhases } : {}),
      ...(this.#queue.length > 0 ? { queue: this.#queue } : {}),
    };
  }

  /**
   * Reports the conversation revision that navigation intents must name.
   *
   * @returns the number of session changes omp accepted
   */
  get revision(): number {
    return this.#revision;
  }

  /**
   * Leaves the conversation once omp accepted a session change: clicks made in
   * the old one are refused from now on, and the view closes.
   */
  leave(): void {
    this.#revision++;
    this.emit({ kind: "conversationRevision", value: this.#revision });
    void this.reset();
  }

  /**
   * Reports whether a view action came from the conversation open now. The
   * webview names the conversation it showed, because the host may already
   * have moved on to another one while the webview still shows the old one.
   *
   * @param path the subagent path the webview showed; empty for the main chat
   * @returns true when the path names the conversation open now
   */
  isShowing(path: unknown): boolean {
    return (
      Array.isArray(path) &&
      path.length === this.#levels.length &&
      path.every((id, index) => id === this.#levels[index]?.id)
    );
  }

  /**
   * Returns the transcript of the subagent on screen.
   *
   * @returns the subagent's transcript, or undefined while the main chat is shown
   */
  openTranscript(): TranscriptStore | undefined {
    return this.#levels.length > 0 ? this.#transcript : undefined;
  }

  /**
   * Opens a subagent one level below the transcript on screen.
   *
   * @param id registry id of the subagent, as the view sent it
   * @param path the subagent path the webview showed when the user opened it
   * @param revision the conversation revision the webview showed
   * @returns resolves once the subagent's transcript is shown
   */
  async open(id: string, path: unknown, revision: unknown): Promise<void> {
    // The webview is untrusted: only a plain id can name a subagent. A click from a view
    // or conversation the host has left, or during a session change, would open the wrong one.
    if (
      typeof id !== "string" ||
      !id ||
      !this.isShowing(path) ||
      revision !== this.#revision ||
      this.isChangingSession()
    ) {
      this.#confirm();

      return;
    }

    // The parent is the transcript on screen, so nested subagents resolve inside their parent's folder.
    const parentFile = this.#levels.at(-1)?.file ?? this.mainFile();
    this.#levels.push({
      id,
      file: parentFile ? subagentTranscriptPath(parentFile, id) : undefined,
    });
    await this.#load();
  }

  /**
   * Leaves the subagent on screen.
   *
   * @param all whether to return straight to the main transcript
   * @param path the subagent path the webview showed when the user went back
   * @param revision the conversation revision the webview showed
   * @returns resolves once the level now on screen is shown
   */
  async close(all: boolean, path: unknown, revision: unknown): Promise<void> {
    // Back leaves the view on screen, also while another level loads. One from a view or
    // conversation that is no longer on screen would leave the wrong level.
    const shown = this.#shownPath;
    if (
      shown.length === 0 ||
      !Array.isArray(path) ||
      path.length !== shown.length ||
      !path.every((id, index) => id === shown[index]) ||
      revision !== this.#revision
    ) {
      this.#confirm();

      return;
    }
    const depth = all ? 0 : shown.length - 1;
    if (depth === 0) {
      await this.reset();

      return;
    }

    // The second click of a double click finds its parent level already loading.
    if (this.#levels.length === depth) {
      return;
    }

    // Drop the level on screen and any that loads below it. The parent level is read again,
    // because it kept running while it was hidden.
    this.#levels.length = depth;
    await this.#load();
  }

  /**
   * Answers a refused open or close, so the webview stops waiting for a change.
   * While a load runs, the load's own update answers instead, so the webview
   * stays on hold until the view it asked for is on screen.
   */
  #confirm(): void {
    if (this.#heldEvents === undefined) {
      this.emit({ kind: "subagentView", value: this.snapshot() });
    }
  }

  /**
   * Closes every level and stops following live events, for example when the session changes.
   * The view closes at once; the returned promise only tracks turning live events off.
   *
   * @returns resolves once omp answered the subscription change; a failure is logged, never thrown
   */
  async reset(): Promise<void> {
    if (this.#levels.length === 0) {
      return;
    }

    // Drop the view first, so a load still in flight cannot bring it back.
    this.#levels = [];
    this.#shownPath = [];
    this.#loadGeneration++;
    this.#heldEvents = undefined;
    this.#transcript = new TranscriptStore();
    this.#transcripts.clear();
    this.#senders = {};
    this.#shownKeys.clear();
    this.#todoPhases = [];
    this.#queue = [];
    this.emit({ kind: "subagentView", value: undefined });
    try {
      await this.#subscribe(false);
    } catch (error) {
      this.logger.warn(`Could not stop following subagent events: ${errorMessage(error)}`);
    }
  }

  /**
   * Routes a CLI frame that concerns the subagent on screen.
   *
   * @param event any validated CLI frame
   */
  handle(event: OmpEvent): void {
    const current = this.#levels.at(-1);
    if (
      !current ||
      (event.type !== "subagent_lifecycle" && event.type !== "subagent_event") ||
      !isRecord(event.payload)
    ) {
      return;
    }

    // While another level loads, the view on screen still belongs to the agent it published.
    const id = event.payload.id;
    const isShown = id !== undefined && id === this.#shownPath.at(-1);

    // A subagent that ended takes no more messages, so its waiting row goes at once;
    // its final transcript is on disk, so it is read once more.
    if (event.type === "subagent_lifecycle") {
      if (event.payload.status === "started") {
        return;
      }
      if (isShown) {
        this.#setQueue([]);
      }
      if (id === current.id) {
        void this.#load();
      }

      return;
    }

    // Live events of other subagents arrive on the same channel and are dropped.
    if (id !== current.id && !isShown) {
      return;
    }
    const inner = isRecord(event.payload.event)
      ? decodeOmpEvent(event.payload.event, this.logger)
      : undefined;
    if (!inner) {
      return;
    }

    // omp reports the whole queue on each change. The agent on screen shows it at once;
    // the agent still loading keeps it for the view its load publishes.
    if (inner.type === "queue_update") {
      const queue = [...inner.steering, ...inner.followUp];
      if (this.#heldEvents && id === current.id) {
        this.#heldQueue = queue;
      }
      if (isShown) {
        this.#setQueue(queue);
      }

      return;
    }
    // omp reports the whole plan on each change outside a direct Todo call; a load replays it in arrival order.
    if (inner.type === "todo_updated" && id === current.id) {
      if (this.#heldEvents) {
        this.#heldEvents.push(inner);
      } else {
        this.#setTodoPhases(inner.phases, true);
      }

      return;
    }
    if (id !== current.id || !isTranscriptEvent(inner)) {
      return;
    }
    if (this.#heldEvents) {
      this.#heldEvents.push(inner);

      return;
    }
    this.#apply(inner, true);
  }

  /**
   * Sends a message to the running subagent on screen, as its user.
   *
   * @param text the message as the user typed it
   * @param path the subagent path the webview showed when the user sent it
   * @returns resolves once the CLI accepted or refused the message
   */
  async steer(text: string, path: unknown): Promise<void> {
    if (typeof text !== "string" || !text.trim()) {
      return;
    }

    // A message for a conversation that is no longer open is never sent to another agent.
    const current = this.#levels.at(-1);
    if (!current || !this.isShowing(path)) {
      this.notifier.warn(
        l10n.t("Message not delivered: the open conversation changed. Your message: {0}", text),
      );

      return;
    }

    // A refused message never reached the subagent; the warning keeps it so the user can copy it.
    try {
      await this.client.send({ type: "steer_subagent", subagentId: current.id, message: text });
    } catch (error) {
      // A conversation that closed meanwhile shows no pop-up.
      if (!this.isDisposed()) {
        this.notifier.warn(
          l10n.t(
            "Message not delivered to {0}: {1}. Your message: {2}",
            current.id,
            errorMessage(error),
            text,
          ),
        );
      }
    }
  }

  /**
   * Stops the running subagent on screen; the main agent and other subagents continue.
   *
   * @param path the subagent path the webview showed when the user stopped it
   * @returns resolves once the CLI answered
   */
  async cancel(path: unknown): Promise<void> {
    // A stop for a conversation that is no longer open is never sent to another agent.
    const current = this.#levels.at(-1);
    if (!current || !this.isShowing(path)) {
      this.notifier.warn(l10n.t("Stop not sent: the open conversation changed."));

      return;
    }
    try {
      await this.client.send({ type: "cancel_subagent", subagentId: current.id });
    } catch (error) {
      // A conversation that closed meanwhile shows no pop-up.
      if (!this.isDisposed()) {
        this.notifier.warn(l10n.t("Could not stop {0}: {1}", current.id, errorMessage(error)));
      }
    }
  }

  /**
   * Shows the subagent on screen from its file, then follows its live events.
   * Live events are turned on before the file is read, so none is missed, and
   * off only after the new view is published, so the view still on screen keeps
   * following its own events, such as its queue, until it is replaced.
   *
   * @returns resolves once the view is published and live events match it, or at once when a newer load replaced it
   */
  async #load(): Promise<void> {
    // Events that arrive from now on wait until the file has been applied. omp reports a queue
    // only when it changes, so the queue starts empty and a finished subagent's queue is dropped.
    const generation = ++this.#loadGeneration;
    const level = this.#levels.at(-1)!;
    const isRunning = this.#isRunning(level.id);
    this.#heldEvents = [];
    this.#heldQueue = [];
    if (isRunning) {
      await this.#follow(true);
    }
    const entries = level.file ? await readTranscriptEntries(level.file) : undefined;
    if (generation !== this.#loadGeneration) {
      return;
    }

    // Go on with the transcript this subagent had when it was last on screen.
    this.#transcript = this.#transcripts.get(level.id) ?? new TranscriptStore();
    this.#transcripts.set(level.id, this.#transcript);

    // A finished subagent takes its background jobs with it.
    if (!isRunning) {
      this.#transcript.loseJobs();
    }

    // Rebuild from the file, apply what arrived meanwhile, then publish the whole view once.
    this.#replace(entries, level.id);
    this.#restoreModel(level.id, entries ?? []);
    this.#todoPhases = latestTodoPhases(entries ?? []) ?? [];
    const held = this.#heldEvents;
    this.#heldEvents = undefined;
    this.#queue = this.#heldQueue;
    for (const event of held) {
      if (event.type === "todo_updated") {
        this.#setTodoPhases(event.phases, false);
      } else {
        this.#apply(event, false);
      }
    }
    this.#shownPath = this.#levels.map((candidate) => candidate.id);
    this.emit({ kind: "subagentView", value: this.snapshot() });
    if (!isRunning) {
      await this.#follow(false);
    }
  }

  /**
   * Turns live subagent events on or off for a load; a refusal is logged, never thrown.
   *
   * @param on whether events are wanted
   * @returns resolves once omp answered
   */
  async #follow(on: boolean): Promise<void> {
    try {
      await this.#subscribe(on);
    } catch (error) {
      this.logger.warn(`Could not change the subagent's live events: ${errorMessage(error)}`);
    }
  }

  /**
   * Replaces the transcript with the entries read from the file.
   *
   * @param entries the file's entries, or undefined when there is no file
   * @param scope the subagent whose calls this file contains
   */
  #replace(entries: readonly Record<string, unknown>[] | undefined, scope: string): void {
    this.#available = entries !== undefined;
    this.#senders = {};
    this.#shownKeys.clear();

    // Each entry keeps its file id, which also keys its sender label.
    const history: RehydratedEntry[] = [];
    const jobFrames = savedJobFrames(entries ?? []);
    for (const entry of entries ?? []) {
      const message = withJobResult(toDisplayMessage(entry), jobFrames);
      if (message === undefined) {
        continue;
      }
      this.#rememberKey(message);
      const entryId = typeof entry.id === "string" ? entry.id : undefined;
      const { shown, sender } = this.#present(message);
      history.push({ entryId, message: shown });
      if (entryId && sender) {
        this.#senders[entryId] = sender;
      }
    }
    // shortcut: a subagent's own compaction does not drop the skills loaded before it, upgrade if subagents start compacting
    this.subagents.restoreHistory(
      history.map(({ message }) => message),
      scope,
    );
    this.#transcript.rehydrate(history);
  }

  /**
   * Fills in the model, thinking level and role a restored worker lacks from its
   * own file. The saved Task result is written when the subagent starts, often
   * before omp picks its model; the subagent's file records the choice, so a
   * reloaded view can still show it. Figures the worker already has are kept.
   *
   * @param id registry id of the subagent on screen
   * @param entries the entries of its file, oldest first
   */
  #restoreModel(id: string, entries: readonly Record<string, unknown>[]): void {
    const worker = this.subagents.snapshot().find((subagent) => subagent.id === id);
    if (!worker) {
      return;
    }

    // The latest change wins, as it does in the subagent's own session.
    const saved: { model?: string; thinkingLevel?: string; modelRole?: string } = {};
    for (const entry of entries) {
      if (entry.type === "session_init") {
        saved.modelRole = typeof entry.modelRole === "string" ? entry.modelRole : saved.modelRole;
        saved.model ??= typeof entry.resolvedModel === "string" ? entry.resolvedModel : undefined;
      } else if (entry.type === "model_change" && typeof entry.model === "string") {
        saved.model = entry.model;
      } else if (
        entry.type === "thinking_level_change" &&
        typeof entry.thinkingLevel === "string"
      ) {
        saved.thinkingLevel = entry.thinkingLevel;
      }
    }

    // Only add what is missing, so a live progress figure is never replaced by an older one.
    const missing = Object.entries(saved).filter(
      ([key, value]) => value !== undefined && worker[key as keyof typeof saved] === undefined,
    );
    if (missing.length > 0) {
      this.subagents.upsert({ ...worker, ...Object.fromEntries(missing) });
    }
  }

  /**
   * Applies one live event, dropping a message the file already supplied.
   *
   * @param event the decoded event of the subagent on screen
   * @param publish whether to publish the change now
   */
  #apply(event: TranscriptEvent, publish: boolean): void {
    // A returned call reports only its background job, whose output its card keeps showing.
    if (
      event.type === "tool_execution_update" &&
      this.#transcript.isReturnedCall(event.toolCallId)
    ) {
      const updated = this.#transcript.updateJob(event.toolCallId, event.partialResult);
      if (!updated) {
        this.#transcript.apply(event);
      } else if (publish) {
        this.emit({ kind: "subagentEntryReplaced", entry: updated });
      }

      return;
    }

    // Tool and preview events never duplicate a finished message.
    if (event.type !== "message_end") {
      this.#transcript.apply(event);
      if (publish) {
        this.emit(
          event.type === "message_start" || event.type === "message_update"
            ? { kind: "subagentStreamingMessage", value: this.#transcript.streamingMessage }
            : {
                kind: "subagentActiveTools",
                value: Array.from(this.#transcript.activeTools.values()),
              },
        );
      }

      return;
    }

    // A message already shown only retires its preview.
    const key = messageKey(event.message);
    if (key && this.#shownKeys.has(key)) {
      const preview = this.#transcript.streamingMessage;
      if (
        preview &&
        (preview.role !== "assistant" ||
          (isRecord(event.message) && event.message.role === "assistant"))
      ) {
        this.#transcript.discardStreamingMessage();
      }
      // A held plan frame replayed after the file may be older than this saved Todo result, so it still sets the plan.
      this.#trackTodo(event.message, publish);
      if (publish) {
        this.emit({ kind: "subagentStreamingMessage", value: this.#transcript.streamingMessage });
      }

      return;
    }
    this.#rememberKey(event.message);
    this.subagents.restoreResult(event.message, this.#levels.at(-1)!.id);
    // A new tool result may change the plan, at the same moment its card appears.
    this.#trackTodo(event.message, publish);

    // Append the message with its sender label, then publish both changes.
    const { shown, sender } = this.#present(event.message);
    const skillCount = this.#transcript.skills.size;
    const appended = this.#transcript.apply({ ...event, message: shown });
    const entry = appended ? this.#transcript.entries.at(-1) : undefined;
    if (entry && sender) {
      this.#senders = { ...this.#senders, [entry.id]: sender };
    }
    if (publish) {
      if (this.#transcript.skills.size > skillCount) {
        this.emit({ kind: "subagentView", value: this.snapshot() });
      }
      this.emit({ kind: "subagentStreamingMessage", value: this.#transcript.streamingMessage });
      if (entry) {
        this.emit({
          kind: "subagentEntriesAppended",
          entries: [entry],
          senders: sender ? { [entry.id]: sender } : {},
        });
      }
    }
  }

  /**
   * Follows a plan change of the subagent on screen from a new Todo tool result.
   * The saved result is used rather than the tool's end event, because a view
   * that opens between the two misses the end event.
   *
   * @param message a new message of the subagent on screen
   * @param publish whether to publish the change now
   */
  #trackTodo(message: unknown, publish: boolean): void {
    if (!isRecord(message) || message.role !== "toolResult" || message.toolName !== "todo") {
      return;
    }
    const phases = message.isError ? undefined : parseTodoPhases(message.details);
    if (phases) {
      this.#setTodoPhases(phases, publish);
    }
  }

  /**
   * Replaces the plan of the subagent on screen.
   *
   * @param phases the new plan
   * @param publish whether to publish the change now
   */
  #setTodoPhases(phases: RpcSessionState["todoPhases"], publish: boolean): void {
    this.#todoPhases = phases;
    if (publish) {
      this.emit({ kind: "subagentTodoPhases", value: phases });
    }
  }

  /**
   * Replaces and publishes the messages waiting for the agent on screen.
   *
   * @param queue the waiting messages, oldest first
   */
  #setQueue(queue: readonly string[]): void {
    this.#queue = queue;
    this.emit({ kind: "subagentQueue", value: queue });
  }

  /**
   * Records a message as shown so live replay cannot duplicate it.
   *
   * @param message a raw message from the file or from an event
   */
  #rememberKey(message: unknown): void {
    const key = messageKey(message);
    if (key) {
      this.#shownKeys.add(key);
    }
  }

  /**
   * Turns messages that other agents wrote into user bubbles with a sender label.
   *
   * omp records the assignment and follow-ups from the parent as user messages
   * attributed to an agent, and messages from other agents as `irc:incoming`
   * custom messages that carry the sender and the text in their details.
   *
   * @param message a raw message from the file or from an event
   * @returns the message to show and, when another agent wrote it, its sender label
   */
  #present(message: unknown): { shown: unknown; sender?: string } {
    if (!isRecord(message)) {
      return { shown: message };
    }

    // The parent is the main agent at the top level, and the outer subagent below it.
    if (message.role === "user" && message.attribution === "agent") {
      const parent = this.#levels.at(-2);

      return { shown: message, sender: parent ? parent.id : l10n.t("Main agent") };
    }

    // An agent-to-agent message becomes a user bubble that names its sender.
    const details = message.details;
    if (
      message.role === "custom" &&
      message.customType === "irc:incoming" &&
      isRecord(details) &&
      typeof details.message === "string"
    ) {
      return {
        shown: { role: "user", content: details.message, timestamp: message.timestamp },
        sender: typeof details.from === "string" ? details.from : l10n.t("Agent"),
      };
    }

    return { shown: message };
  }

  /**
   * Reports whether a subagent can still produce live events.
   *
   * @param id registry id of the subagent
   * @returns true while it is pending or running
   */
  #isRunning(id: string): boolean {
    const status = this.subagents.snapshot().find((subagent) => subagent.id === id)?.status;

    return status === "running" || status === "pending";
  }

  /**
   * Asks for token-level subagent events on or off. omp has no per-subagent
   * filter, so the events of every subagent arrive while they are on.
   * Changes run in order and each one sends only what the view still needs,
   * so overlapping opens and closes end at the latest wish.
   *
   * @param on whether events are wanted
   * @returns resolves once omp has the level the view needs, and rejects when omp refused this change
   */
  async #subscribe(on: boolean): Promise<void> {
    this.#wantsEvents = on;
    const change = this.#subscription.catch(() => {}).then(async () => this.#syncSubscription());
    this.#subscription = change;

    return change;
  }

  /**
   * Sends the subscription level the view needs when omp does not have it yet.
   * The confirmed level changes only after omp accepted, so a refused change
   * is asked for again by the next view that needs it.
   *
   * @returns resolves once omp accepted the change, or at once when nothing changes
   */
  async #syncSubscription(): Promise<void> {
    const on = this.#wantsEvents;
    if (on === this.#isSubscribed || this.isInactive()) {
      return;
    }
    await this.client.send({
      type: "set_subagent_subscription",
      level: on ? "events" : "progress",
    });
    this.#isSubscribed = on;
  }
}
