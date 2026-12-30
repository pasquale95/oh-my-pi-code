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
  const parentToolCallId = stringOrUndefined(payload.parentToolCallId);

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
      this.upsert(subagent);
    }
  }

  /**
   * Restores worker identity and status from structured Task and background-job results.
   *
   * @param message one persisted or live tool-result message
   */
  restoreResult(message: unknown): void {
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
    // Mark persisted in-flight workers that no longer have a live process as interrupted.
    const liveIds = new Set<string>();
    for (const subagent of liveSubagents) {
      liveIds.add(subagent.id);
    }
    const restored = this.snapshot();
    for (let index = 0; index < restored.length; index++) {
      const subagent = restored[index];
      if (
        subagent &&
        (subagent.status === "pending" || subagent.status === "running") &&
        !liveIds.has(subagent.id)
      ) {
        restored[index] = { ...subagent, status: "aborted" };
      }
    }

    // Preserve terminal history and let the live snapshot win for matching workers.
    this.replace([...restored, ...liveSubagents]);
  }

  /**
   * Replaces the whole registry.
   *
   * @param subagents the authoritative snapshots
   */
  replace(subagents: readonly SubagentSnapshot[]): void {
    this.#subagents.clear();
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
    this.#subagents.set(subagent.id, { ...current, ...subagent });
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
