// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { EarlierHistory, HostDelta } from "../protocol/host-state";
import { isRecord } from "../protocol/json";
import { OmpClient } from "../rpc/client";
import { settledJobResult, TranscriptStore, type RehydratedEntry } from "./transcript-store";

/**
 * Walks from a leaf to the root of the session tree.
 *
 * Corrupt parent links and cycles stop the walk instead of producing an
 * invented order.
 *
 * @param entries the session's entries in append order
 * @param leafId the endpoint to start from, or null when nothing is active
 * @returns the entries from the root to the leaf, oldest first
 */
export function pathToRoot(
  entries: readonly unknown[],
  leafId: string | null,
): Record<string, unknown>[] {
  // An explicit null leaf means the conversation has no active branch.
  if (leafId === null) {
    return [];
  }

  // Index by entry id so the walk is a lookup per step rather than a scan.
  const byId = new Map<string, Record<string, unknown>>();
  for (const entry of entries) {
    if (isRecord(entry) && typeof entry.id === "string") {
      byId.set(entry.id, entry);
    }
  }

  // Walk from the leaf to the root, stopping at a missing parent or a repeat.
  const path: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  let current = byId.get(leafId);
  while (current) {
    const id = current.id as string;
    if (seen.has(id)) {
      break;
    }
    seen.add(id);
    path.push(current);
    const parentId = current.parentId;
    current = typeof parentId === "string" ? byId.get(parentId) : undefined;
  }

  return path.reverse();
}

/**
 * Selects the entries omp currently treats as the live conversation.
 *
 * Only the ancestry of the CLI's leaf is returned, in conversation order, so a
 * session that was rewound or branched in the terminal never shows the
 * abandoned path.
 *
 * @param entries the session's entries in append order
 * @param leafId the CLI's active endpoint, or null when nothing is active
 * @returns the entries on the active path, oldest first
 */
export function selectActivePath(
  entries: readonly unknown[],
  leafId: string | null,
): readonly Record<string, unknown>[] {
  // Honour the latest `/clear` boundary on the path.
  const path = pathToRoot(entries, leafId);
  const boundary = path.findLastIndex((entry) => entry.type === "reset_boundary");

  return boundary >= 0 ? path.slice(boundary + 1) : path;
}

/**
 * Splits the active path at the point the latest compaction or handoff keeps.
 *
 * What the agent still sees starts at the compaction's first kept entry, or at
 * the compaction itself when that entry is missing. Tool results at the start of
 * that tail belong to calls the split hides, so they stay out of the view.
 *
 * @param path the active path, oldest first
 * @param collapse whether the earlier entries are left out of `visible`
 * @returns the entries to show, and the entries before the split
 */
export function selectVisiblePath(
  path: readonly Record<string, unknown>[],
  collapse: boolean,
): { visible: readonly Record<string, unknown>[]; earlier: readonly Record<string, unknown>[] } {
  // Only the latest compaction decides what the agent still sees.
  const compaction = path.findLastIndex((entry) => entry.type === "compaction");
  if (compaction < 0) {
    return { visible: path, earlier: [] };
  }

  // The tail starts at the first kept entry when it lies before the compaction.
  const kept = path.findIndex((entry) => entry.id === path[compaction]!.firstKeptEntryId);
  let start = kept >= 0 && kept < compaction ? kept : compaction;
  while (start < compaction) {
    const { type, message } = path[start]!;
    if (type !== "message" || !isRecord(message) || message.role !== "toolResult") {
      break;
    }
    start++;
  }

  return { visible: collapse ? path.slice(start) : path, earlier: path.slice(0, start) };
}

/**
 * Converts one persisted entry into the message the transcript adapter reads.
 *
 * @param entry one entry from the active path
 * @returns the displayable message, or undefined for entries with no display row
 */
export function toDisplayMessage(entry: Record<string, unknown>): unknown {
  const timestamp = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : undefined;

  // Ordinary messages reach the adapter unchanged; roles it does not know are dropped there.
  if (entry.type === "message") {
    return entry.message;
  }

  // Custom messages keep their type and payload so the adapter can distinguish
  // skill invocations and advisor notes from entries it must not display.
  if (entry.type === "custom_message") {
    return {
      role: "custom",
      customType: entry.customType,
      content: entry.content,
      details: entry.details,
      display: entry.display,
      attribution: entry.attribution,
      timestamp,
    };
  }

  // A compaction keeps its summary and method so the transcript can show what replaced the history.
  if (entry.type === "compaction" && typeof entry.summary === "string") {
    return {
      role: "compactionSummary",
      summary: entry.summary,
      method: typeof entry.method === "string" ? entry.method : undefined,
      tokensBefore: typeof entry.tokensBefore === "number" ? entry.tokensBefore : undefined,
      timestamp,
    };
  }

  // A branch summary records what happened on the path left behind; an empty one only marks a discarded entry.
  if (
    entry.type === "branch_summary" &&
    typeof entry.summary === "string" &&
    entry.summary !== ""
  ) {
    return { role: "branchSummary", summary: entry.summary, timestamp };
  }

  return undefined;
}

/**
 * Collects the last frames that finished background jobs saved. A job that ends after its call
 * returned saves its frame in a later entry.
 *
 * @param entries the session's entries in order
 * @returns the frames by the id of the call that started each job
 */
export function savedJobFrames(
  entries: readonly Record<string, unknown>[],
): ReadonlyMap<string, unknown> {
  const frames = new Map<string, unknown>();
  for (const entry of entries) {
    if (
      entry.type === "custom" &&
      entry.customType === "job_result" &&
      isRecord(entry.data) &&
      typeof entry.data.toolCallId === "string"
    ) {
      frames.set(entry.data.toolCallId, entry.data.result);
    }
  }

  return frames;
}

/**
 * Gives a call's result row the final frame its background job saved, when it has one.
 *
 * @param message a displayable message
 * @param jobFrames the saved last frames of finished jobs, by the id of the call that started them
 * @returns the message with the job's final result, or the message unchanged
 */
export function withJobResult(message: unknown, jobFrames: ReadonlyMap<string, unknown>): unknown {
  // Only a result row of a call whose job saved a settled frame changes.
  if (
    !isRecord(message) ||
    message.role !== "toolResult" ||
    typeof message.toolCallId !== "string"
  ) {
    return message;
  }
  const result = settledJobResult(jobFrames.get(message.toolCallId));

  return result ? { ...message, ...result } : message;
}

/**
 * Rebuilds one transcript from the CLI's active conversation path.
 */
export class TranscriptHydrator {
  /**
   * Creates a transcript hydrator.
   *
   * @param client reads the session's entries and active leaf from omp
   * @param transcript receives rebuilt entries
   * @param isInactive reports whether live session work may still publish
   * @param emit publishes the replacement delta
   * @param restore restores non-transcript state from raw history
   * @param collapsePreferred reports whether the user wants compacted history collapsed
   */
  constructor(
    private readonly client: OmpClient,
    private readonly transcript: TranscriptStore,
    private readonly isInactive: () => boolean,
    private readonly emit: (delta: HostDelta) => void,
    private readonly restore: (message: unknown) => void,
    private readonly collapsePreferred: () => boolean,
  ) {}

  /**
   * Fetches the session's entries and seeds the transcript with the path omp
   * currently has selected.
   *
   * @param options the history replacement options
   * @param options.expanded whether earlier history is shown; it is remembered only when the replacement is applied
   * @param options.shouldApply asked once the entries arrive; a replacement it refuses is dropped
   * @param options.keepNoticesSince keeps the notices added at or after this time
   * @returns whether the replacement was applied and published
   */
  async rehydrate(
    options: { expanded?: boolean; shouldApply?: () => boolean; keepNoticesSince?: number } = {},
  ): Promise<boolean> {
    // A dead connection cannot produce a transcript to seed.
    if (this.isInactive()) {
      return false;
    }

    // The CLI resolves saved image payloads before returning the entries.
    const expanded = options.expanded ?? this.transcript.historyExpanded;
    const { history, earlierHistory, restorable, contextStart } = await this.#readHistory(expanded);

    // The connection may have died, or the reply gone stale, while history was read.
    if (this.isInactive() || (options.shouldApply && !options.shouldApply())) {
      return false;
    }
    this.transcript.historyExpanded = expanded;

    // Rebuild the transcript, then restore state derived from the whole path, hidden part included.
    this.transcript.rehydrate(history, earlierHistory, options.keepNoticesSince, contextStart);
    this.transcript.noteReturnedCalls(restorable);
    for (const message of restorable) {
      this.restore(message);
    }

    // A rebuilt transcript REPLACES the webview's scrollback (new session,
    // session switch, compaction) — appending it through entriesAppended would
    // paste the fresh page onto the old conversation.
    this.emit({
      kind: "entriesReplaced",
      entries: this.transcript.entries,
      branchableEntryIds: [...this.transcript.branchableEntryIds],
      earlierHistory,
    });
    this.emit({ kind: "skills", value: [...this.transcript.skills.keys()] });

    return true;
  }

  /**
   * Reads the entries on the CLI's active conversation path.
   *
   * @param expanded whether earlier history is shown
   * @returns the transcript-visible entries, oldest first, the state of the
   * control that shows or hides the history a compaction replaced, every
   * message on the path, oldest first, for state that outlives a collapsed view,
   * and the index in the entries of the first row the model's context still holds
   */
  async #readHistory(expanded: boolean): Promise<{
    history: RehydratedEntry[];
    earlierHistory: EarlierHistory | undefined;
    restorable: unknown[];
    contextStart: number;
  }> {
    const { entries, leafId } = await this.client.send({ type: "get_entries" });

    // The user's preference collapses the history unless the reader expanded it.
    const preferred = this.collapsePreferred();
    const collapse = preferred && !expanded;
    const path = selectActivePath(entries, leafId);
    const { visible, earlier } = selectVisiblePath(path, collapse);

    const jobFrames = savedJobFrames(path);

    // Only entries the adapter can render become rows; the path decides which ones exist.
    const history: RehydratedEntry[] = [];
    let contextStart: number | undefined;
    let beforeEntryId: string | undefined;
    const keptStart = collapse ? 0 : earlier.length;
    for (const [index, entry] of visible.entries()) {
      const message = withJobResult(toDisplayMessage(entry), jobFrames);
      if (message === undefined) {
        continue;
      }
      history.push({ entryId: entry.id as string, message });
      contextStart ??= index >= keptStart ? history.length - 1 : undefined;

      // The first displayed row the agent still remembers marks where the earlier history ends.
      if (beforeEntryId === undefined && index >= keptStart) {
        beforeEntryId = entry.id as string;
      }
    }

    // The control counts the conversation messages that sit before the split.
    const count = earlier.filter(
      (entry) =>
        entry.type === "message" &&
        isRecord(entry.message) &&
        (entry.message.role === "user" || entry.message.role === "assistant"),
    ).length;

    // Subagents spawned before a compaction stay listed even when the view hides their turn.
    const hidden = collapse ? earlier : [];
    const restorable = [
      ...hidden.flatMap((entry) => toDisplayMessage(entry) ?? []),
      ...history.map((row) => row.message),
    ];

    return {
      history,
      earlierHistory:
        preferred && count > 0 ? { count, expanded: !collapse, beforeEntryId } : undefined,
      restorable,
      contextStart: contextStart ?? history.length,
    };
  }
}
