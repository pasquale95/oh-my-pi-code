// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { isRecord } from "../protocol/json";
import type { ImageContent } from "../protocol/omp";
import type { SessionTree } from "../protocol/webview-messages";
import { guidedGoalCommand } from "./guided-goal";
import { pathToRoot } from "./transcript-hydrator";

const PREVIEW_LIMIT = 200;

/**
 * Tells whether a session entry is a raw user message.
 *
 * @param entry the session entry
 * @returns true for a persisted user message, false for every other entry
 */
function isUserMessage(entry: Record<string, unknown> | undefined): boolean {
  return entry?.type === "message" && isRecord(entry.message) && entry.message.role === "user";
}

/**
 * Reads the composer draft a user message restores.
 *
 * @param entry a session entry, if any
 * @returns the message text and resolvable images, or undefined for a non-user entry or empty text
 */
export function messageDraft(
  entry: Record<string, unknown> | undefined,
): { text: string; images: readonly ImageContent[] } | undefined {
  const message = entry?.type === "message" ? entry.message : undefined;
  if (!isRecord(message) || message.role !== "user") {
    return undefined;
  }

  // Text parts join into the prompt; images keep only bytes the CLI could resolve.
  const parts = Array.isArray(message.content) ? message.content : [];
  const text = parts
    .flatMap((part) =>
      isRecord(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : [],
    )
    .join("\n")
    .trim();
  const images = parts.filter(
    (part): part is ImageContent =>
      isRecord(part) &&
      part.type === "image" &&
      typeof part.data === "string" &&
      part.data.length > 0 &&
      !part.data.startsWith("blob:"),
  );
  if (!text) {
    return undefined;
  }

  return { text: guidedGoalCommand(text), images };
}

/**
 * Builds the one-line preview of a user message.
 *
 * @param entry a user message entry
 * @returns its first non-empty line, at most 200 characters
 */
function previewText(entry: Record<string, unknown>): string {
  const line = (messageDraft(entry)?.text ?? "").split("\n").find((part) => part.trim() !== "");

  return (line ?? "").slice(0, PREVIEW_LIMIT);
}

/**
 * Projects a session's entries onto its user messages and their branches.
 *
 * @param sessionId the session the entries belong to
 * @param entries the session's entries in append order
 * @param leafId the CLI's active endpoint, or null when nothing is active
 * @returns the user messages in append order, each with its nearest user ancestor
 */
export function buildSessionTree(
  sessionId: string,
  entries: readonly unknown[],
  leafId: string | null,
): SessionTree {
  // Index records by id, keeping append order for tips and labels.
  const records = entries.filter(
    (entry): entry is Record<string, unknown> => isRecord(entry) && typeof entry.id === "string",
  );
  const byId = new Map(records.map((entry) => [entry.id as string, entry]));

  // Resolve labels: later label entries replace earlier ones; an empty label clears.
  const labels = new Map<string, string>();
  for (const entry of records) {
    if (entry.type === "label" && typeof entry.targetId === "string") {
      if (typeof entry.label === "string" && entry.label) {
        labels.set(entry.targetId, entry.label);
      } else {
        labels.delete(entry.targetId);
      }
    }
  }

  // Mark the full root-to-leaf path, ignoring /clear cuts so the tree shows everything.
  const active = new Set(pathToRoot(records, leafId).map((entry) => entry.id as string));

  /**
   * Lists the user messages on an entry's ancestry, nearest first.
   *
   * @param entry the entry to start from
   * @returns user message ids, the entry itself first when it is one
   */
  const userAncestors = (entry: Record<string, unknown>): string[] => {
    const found: string[] = [];
    const seen = new Set<string>();
    let current: Record<string, unknown> | undefined = entry;
    while (current && !seen.has(current.id as string)) {
      seen.add(current.id as string);
      if (isUserMessage(current)) {
        found.push(current.id as string);
      }
      current = typeof current.parentId === "string" ? byId.get(current.parentId) : undefined;
    }

    return found;
  };

  // ponytail: tips walk every entry's ancestry, O(entries × depth); index subtrees if sessions get huge.
  const tips = new Map<string, string>();
  for (const entry of records) {
    for (const id of userAncestors(entry)) {
      tips.set(id, entry.id as string);
    }
  }

  // Project each user message with its nearest user ancestor.
  const nodes = records.filter(isUserMessage).map((entry) => {
    const id = entry.id as string;
    const label = labels.get(id);

    // omp over RPC refuses to move onto a question's answer, since that reopens the question.
    const tip = tips.get(id) ?? id;
    const tipMessage = byId.get(tip)?.message;
    const reopensAsk =
      isRecord(tipMessage) && tipMessage.role === "toolResult" && tipMessage.toolName === "ask";

    return {
      id,
      parentId: userAncestors(entry)[1] ?? null,
      text: previewText(entry),
      ...(label ? { label } : {}),
      onActivePath: active.has(id),
      ...(reopensAsk ? {} : { tip }),
    };
  });

  return { sessionId, nodes };
}
