// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { HostDelta, SubagentSnapshot } from "../protocol/host-state";
import { isRecord } from "../protocol/json";
import type { CompactionBoundaries } from "../protocol/omp";

/**
 * Converts a CLI subagent payload into the webview snapshot shape when it has the required fields.
 *
 * @param payload raw subagent payload from the CLI
 * @param rawStatus raw lifecycle or progress status
 * @returns a renderable subagent snapshot, or undefined when required fields are absent
 */
export function subagentSnapshotFromPayload(
  payload: unknown,
  rawStatus: unknown,
): SubagentSnapshot | undefined {
  // Progress frames carry their identity inside progress; lifecycle and saved results carry it directly.
  if (!isRecord(payload)) {
    return undefined;
  }
  const progress = isRecord(payload.progress) ? payload.progress : undefined;
  const id = progress?.id ?? payload.id;
  if (
    typeof id !== "string" ||
    typeof payload.index !== "number" ||
    typeof payload.agent !== "string"
  ) {
    return undefined;
  }

  // The CLI reports a spawn as "started"; the registry speaks in run states.
  const status = rawStatus === "started" ? "running" : rawStatus;
  if (!isSubagentStatus(status)) {
    return undefined;
  }

  // Optional progress fields are read only after the identity is validated.
  const description = firstString(progress?.description, payload.description);
  const currentTool = stringOrUndefined(progress?.currentTool);
  const lastIntent = stringOrUndefined(progress?.lastIntent);
  const currentCommands = commandNames(progress?.currentToolCommands);
  const task = stringOrUndefined(payload.task);
  const parentToolCallId = stringOrUndefined(payload.parentToolCallId) || undefined;

  // Live frames nest the run figures under progress; saved Task results carry them directly.
  const figures = runFigures(progress ?? payload);
  const compactionBoundaries = boundariesOrUndefined(payload.compactionBoundaries);

  return {
    id,
    index: payload.index,
    agent: payload.agent,
    status,
    ...(description === undefined ? {} : { description }),
    ...(task === undefined ? {} : { task }),
    ...(parentToolCallId === undefined ? {} : { parentToolCallId }),
    ...(currentTool === undefined ? {} : { currentTool }),
    ...(lastIntent === undefined ? {} : { lastIntent }),
    // Every progress frame sets the programs, so a finished bash call does not leave its names behind.
    ...(progress ? { currentCommands } : {}),
    ...figures,
    ...(compactionBoundaries === undefined ? {} : { compactionBoundaries }),
  };
}

/**
 * Narrows the compaction positions a worker's frame carries.
 *
 * @param value the raw `compactionBoundaries` field
 * @returns the positions, null when omp will not compact the worker, or undefined when not reported
 */
function boundariesOrUndefined(value: unknown): CompactionBoundaries | null | undefined {
  if (value === null) {
    return null;
  }
  const thresholdPercent = isRecord(value) ? numberOrUndefined(value.thresholdPercent) : undefined;
  if (!isRecord(value) || thresholdPercent === undefined) {
    return undefined;
  }

  return {
    thresholdPercent,
    speculationPercent: numberOrUndefined(value.speculationPercent) ?? null,
  };
}

/**
 * Reads the model and usage figures one run reports, leaving out the missing ones.
 *
 * @param run a progress frame, saved Task result or background-job entry
 * @returns the figures present on the run
 */
function runFigures(run: Record<string, unknown>): Partial<SubagentSnapshot> {
  const figures = {
    model: stringOrUndefined(run.resolvedModel),
    modelRole: stringOrUndefined(run.modelRole),
    thinkingLevel: stringOrUndefined(run.resolvedThinkingLevel),
    contextWindow: numberOrUndefined(run.contextWindow),
    contextTokens: numberOrUndefined(run.contextTokens),
    tokens: numberOrUndefined(run.tokens),
    requests: numberOrUndefined(run.requests),
    cost: numberOrUndefined(run.cost),
    durationMs: numberOrUndefined(run.durationMs),
  };

  return Object.fromEntries(Object.entries(figures).filter(([, value]) => value !== undefined));
}

/**
 * Narrows an optional payload field to a finite number.
 *
 * @param value the raw field value
 * @returns the number, or undefined when the field carries something else
 */
function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Names the programs a worker's bash call runs, as omp highlights them in progress frames.
 *
 * @param value the raw `currentToolCommands` list
 * @returns the distinct program names (or command lines when omp has no name) joined by ` · `, or undefined when there are none
 */
function commandNames(value: unknown): string | undefined {
  // A malformed list or entry contributes nothing instead of failing the frame.
  if (!Array.isArray(value)) {
    return undefined;
  }
  const names = new Set<string>();
  for (const command of value) {
    const name = isRecord(command) ? firstString(command.name, command.label) : undefined;
    if (name) {
      names.add(name);
    }
  }

  return names.size > 0 ? [...names].join(" · ") : undefined;
}

/**
 * Validates one subagent lifecycle status.
 *
 * @param value raw lifecycle status
 * @returns true when the status is renderable
 */
function isSubagentStatus(value: unknown): value is SubagentSnapshot["status"] {
  return ["pending", "running", "completed", "failed", "aborted"].includes(value as string);
}

/**
 * Owns the subagent registry shown on the parent Task card: live lifecycle
 * frames, restored history, and reconciliation against a new CLI process.
 */
export class SubagentStore {
  #subagents = new Map<string, SubagentSnapshot>();
  // Launch positions per conversation, keyed by Task call, or by worker when no call started it.
  readonly #launches = new Map<string, Map<string, number>>();
  // Launch keys seen only in live frames, which a history rebuild must not forget.
  readonly #unsaved = new Set<string>();

  /**
   * Creates a subagent store.
   *
   * @param emit publishes the new registry snapshot
   */
  constructor(private readonly emit: (delta: HostDelta) => void) {}

  /**
   * Returns the registry ordered by spawn index.
   *
   * @returns subagent snapshots
   */
  snapshot(): SubagentSnapshot[] {
    return Array.from(this.#subagents.values()).sort(
      (left, right) => left.index - right.index || left.id.localeCompare(right.id),
    );
  }

  /**
   * Applies one lifecycle or progress payload from the CLI.
   *
   * @param payload raw subagent payload
   * @param status lifecycle or progress status
   */
  applyPayload(payload: unknown, status: unknown): void {
    const subagent = subagentSnapshotFromPayload(payload, status);
    if (subagent) {
      if (!this.#subagents.has(subagent.id)) {
        this.#recordLaunch(subagent);
      }
      this.upsert(subagent);
    }
  }

  /**
   * Gives a new live worker the next position when its conversation has no Task call for it,
   * such as a worker that an eval cell started. Workers of one call share its position.
   *
   * @param worker worker seen for the first time
   */
  #recordLaunch(worker: SubagentSnapshot): void {
    const scope = parentScope(worker.id);
    const ranks = this.#launches.get(scope) ?? new Map<string, number>();
    const key = worker.parentToolCallId ?? worker.id;
    if (!ranks.has(key)) {
      ranks.set(key, ranks.size);
      this.#unsaved.add(key);
      this.#launches.set(scope, ranks);
    }
  }

  /**
   * Rebuilds one conversation's task order, including turns hidden by compaction.
   *
   * @param messages messages on the active path in conversation order
   * @param scope parent worker ID, empty for the main chat
   */
  restoreHistory(messages: readonly unknown[], scope = ""): void {
    // Replacing a branch must also forget calls that no longer belong to it.
    const previous = this.#launches.get(scope);
    const ranks = new Map<string, number>();
    this.#launches.set(scope, ranks);
    for (const message of messages) {
      if (isRecord(message) && message.role === "assistant") {
        recordTasks(message.content, ranks);
      } else {
        this.#restoreWorkers(message);
      }
    }
    if (previous) {
      this.#launches.set(scope, this.#keepLiveLaunches(ranks, previous));
    }
    this.#refreshRanks(scope);
  }

  /**
   * Puts launches that the history does not hold back after the launches they followed.
   *
   * @param calls positions of the Task calls in the history
   * @param previous positions before the history was read
   * @returns positions of the calls and of those launches
   */
  #keepLiveLaunches(
    calls: ReadonlyMap<string, number>,
    previous: ReadonlyMap<string, number>,
  ): Map<string, number> {
    const order = [...calls.keys()];
    let next = 0;
    for (const key of previous.keys()) {
      // A saved call that left the history matches neither case and is forgotten.
      const position = order.indexOf(key);
      if (position !== -1) {
        next = Math.max(next, position + 1);
        this.#unsaved.delete(key);
      } else if (this.#unsaved.has(key)) {
        order.splice(next, 0, key);
        next++;
      }
    }

    return new Map(order.map((key, rank) => [key, rank]));
  }

  /**
   * Records task invocations or restores the workers described by a result.
   *
   * @param message a finished conversation message
   * @param scope parent worker ID, empty for the main chat
   */
  restoreResult(message: unknown, scope = ""): void {
    if (!isRecord(message) || message.role !== "assistant") {
      this.#restoreWorkers(message);
      return;
    }

    // A worker may already be running when its assistant turn becomes permanent.
    const ranks = this.#launches.get(scope) ?? new Map<string, number>();
    const before = ranks.size;
    recordTasks(message.content, ranks);
    this.#launches.set(scope, ranks);
    if (ranks.size !== before) {
      this.#refreshRanks(scope);
    }
  }

  /**
   * Resolves a worker against its own parent's transcript only.
   *
   * @param worker worker to locate
   * @returns worker with its current launch rank, or no rank for missing history
   */
  #ranked(worker: SubagentSnapshot): SubagentSnapshot {
    const ranks = this.#launches.get(parentScope(worker.id));
    if (!ranks) {
      return worker;
    }
    const call = worker.parentToolCallId;
    const rank = (call ? ranks.get(call) : undefined) ?? ranks.get(worker.id);
    if (worker.launchRank === rank) {
      return worker;
    }
    if (rank === undefined) {
      const { launchRank: _, ...unranked } = worker;
      return unranked;
    }

    return { ...worker, launchRank: rank };
  }

  /**
   * Publishes a correction only when a known worker gains or loses a position.
   *
   * @param scope conversation whose calls changed
   */
  #refreshRanks(scope: string): void {
    let changed = false;
    for (const [id, worker] of this.#subagents) {
      if (parentScope(id) !== scope) {
        continue;
      }
      const ranked = this.#ranked(worker);
      if (ranked !== worker) {
        this.#subagents.set(id, ranked);
        changed = true;
      }
    }
    if (changed) {
      this.#emitRegistry();
    }
  }

  /**
   * Restores worker identity and status from Task and background-job results.
   *
   * @param message one persisted or live result
   */
  #restoreWorkers(message: unknown): void {
    // Only tool results and delivered async completions carry worker details.
    if (
      !isRecord(message) ||
      !isRecord(message.details) ||
      (message.role !== "toolResult" &&
        !(message.role === "custom" && message.customType === "async-result"))
    ) {
      return;
    }
    const details = message.details;

    // Task progress establishes the parent identity; settled results override progress.
    if (message.toolName === "task" && typeof message.toolCallId === "string") {
      this.#restoreTaskResults(details, message.toolCallId);
    }

    // Delivery notifications and Wait snapshots use different canonical agent-id fields.
    this.#restoreJobResults(details);
  }

  /**
   * Reconciles restored workers with the new CLI process's live registry.
   *
   * @param liveSubagents workers known to the connected CLI process
   */
  reconcile(liveSubagents: readonly SubagentSnapshot[]): void {
    // The live registry can omit the parent recorded by the saved Task result.
    const liveIds = new Set<string>();
    for (const worker of liveSubagents) {
      liveIds.add(worker.id);
      const parent = this.#subagents.get(worker.id)?.parentToolCallId;
      const live =
        parent && !worker.parentToolCallId ? { ...worker, parentToolCallId: parent } : worker;
      this.#subagents.set(worker.id, this.#ranked(live));
    }

    // A saved worker with no remaining process was interrupted.
    for (const [id, worker] of this.#subagents) {
      if ((worker.status === "pending" || worker.status === "running") && !liveIds.has(id)) {
        this.#subagents.set(id, { ...worker, status: "aborted" });
      }
    }
    this.#emitRegistry();
  }

  /**
   * Replaces the whole registry.
   *
   * @param subagents the authoritative snapshots
   */
  replace(subagents: readonly SubagentSnapshot[]): void {
    this.#subagents.clear();
    this.#launches.clear();
    this.#unsaved.clear();
    for (const subagent of subagents) {
      this.#subagents.set(subagent.id, subagent);
    }
    this.#emitRegistry();
  }

  /**
   * Merges one subagent snapshot into the registry.
   *
   * @param subagent the changed worker
   */
  upsert(subagent: SubagentSnapshot): void {
    const current = this.#subagents.get(subagent.id);
    this.#subagents.set(subagent.id, this.#ranked({ ...current, ...subagent }));
    this.#emitRegistry();
  }

  /**
   * Restores workers described by a Task tool's structured result.
   *
   * @param details the structured task result
   * @param toolCallId the id of the Task tool call
   */
  #restoreTaskResults(details: Record<string, unknown>, toolCallId: string): void {
    const progress = Array.isArray(details.progress) ? details.progress : [];
    const results = Array.isArray(details.results) ? details.results : [];
    for (const item of [...progress, ...results]) {
      if (!isRecord(item)) {
        continue;
      }
      const settled = results.includes(item);
      const status = settled ? settledStatus(item) : item.status;
      const snapshot = subagentSnapshotFromPayload(
        { ...item, parentToolCallId: toolCallId },
        status,
      );
      if (!snapshot) {
        continue;
      }

      // A settled result always wins over an earlier progress-only snapshot.
      const current = this.#subagents.get(snapshot.id);
      if (
        !current ||
        settled ||
        current.status === "pending" ||
        (current.status === "running" && snapshot.status !== "pending")
      ) {
        this.upsert(snapshot);
      } else if (!current.parentToolCallId && snapshot.parentToolCallId) {
        // A late launch record can identify an already finished worker without reviving it.
        this.upsert({ ...current, parentToolCallId: snapshot.parentToolCallId });
      }
    }
  }

  /**
   * Restores worker status and run figures described by background-job details.
   *
   * @param details the background-job delivery details
   */
  #restoreJobResults(details: Record<string, unknown>): void {
    for (const job of Array.isArray(details.jobs) ? details.jobs : []) {
      if (!isRecord(job) || job.type !== "task") {
        continue;
      }
      const id =
        typeof job.agentId === "string"
          ? job.agentId
          : typeof job.agentUrlId === "string"
            ? job.agentUrlId
            : (job.id ?? job.jobId);
      const current = typeof id === "string" ? this.#subagents.get(id) : undefined;
      const status = job.status === "cancelled" ? "aborted" : job.status;
      if (
        current &&
        (current.status === "running" || current.status === "pending") &&
        isSubagentStatus(status)
      ) {
        this.upsert({ ...current, ...runFigures(job), status });
      }
    }
  }

  /** Publishes the ordered registry. */
  #emitRegistry(): void {
    this.emit({ kind: "subagents", value: this.snapshot() });
  }
}

/**
 * Names the conversation that started a worker.
 *
 * @param id worker registry ID
 * @returns the parent worker's ID, or empty for the main chat
 */
function parentScope(id: string): string {
  return id.substring(0, id.lastIndexOf("."));
}

/**
 * Recognizes an invocation with an ID that workers can reference.
 *
 * @param part assistant content block
 * @returns whether this is a named Task call
 */
function isTaskCall(part: unknown): part is { id: string } {
  return (
    isRecord(part) &&
    part.type === "toolCall" &&
    part.name === "task" &&
    typeof part.id === "string" &&
    part.id !== ""
  );
}

/**
 * Adds each invocation at its first position, never at its result's position.
 *
 * @param content assistant message blocks in protocol order
 * @param ranks call positions in the conversation
 */
function recordTasks(content: unknown, ranks: Map<string, number>): void {
  if (!Array.isArray(content)) {
    return;
  }
  for (const part of content) {
    if (isTaskCall(part) && !ranks.has(part.id)) {
      ranks.set(part.id, ranks.size);
    }
  }
}

/**
 * Derives a terminal status from one settled Task result item.
 *
 * @param item the settled progress or result item
 * @returns the terminal status, or undefined when it carries none
 */
function settledStatus(item: Record<string, unknown>): unknown {
  if (item.aborted === true) {
    return "aborted";
  }
  if (typeof item.exitCode !== "number") {
    return undefined;
  }

  return item.exitCode === 0 && item.error === undefined ? "completed" : "failed";
}

/**
 * Returns the first value that is a string.
 *
 * @param values candidate values in precedence order
 * @returns the first string, or undefined when none is
 */
function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string") {
      return value;
    }
  }

  return undefined;
}

/**
 * Narrows an optional payload field to a string.
 *
 * @param value the raw field value
 * @returns the string, or undefined when the field carries something else
 */
function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
