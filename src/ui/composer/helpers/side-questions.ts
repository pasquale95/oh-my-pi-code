// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { BtwTopic, BtwTurn, WireMessage } from "../../../protocol/omp";

/**
 * Finds the turn a topic is currently on: its last follow-up, else its opening question.
 *
 * @param topic the side-question topic
 * @returns the latest turn of the topic
 */
export function latestTurn(topic: BtwTopic): BtwTurn {
  return topic.followUps?.at(-1) ?? topic;
}

/**
 * Lists every turn of a topic in the order they were asked.
 *
 * @param topic the side-question topic
 * @returns the opening turn followed by its follow-ups
 */
export function topicTurns(topic: BtwTopic): readonly BtwTurn[] {
  return [topic, ...(topic.followUps ?? [])];
}

/**
 * Tells whether a topic is still answering, which only its latest turn can be.
 *
 * @param topic the side-question topic
 * @returns true while the latest turn runs
 */
export function isTopicRunning(topic: BtwTopic): boolean {
  return latestTurn(topic).status === "running";
}

/**
 * Tells whether any topic is answering; omp runs one side question at a time.
 *
 * @param topics the side-question topics
 * @returns true when one of them runs
 */
export function isAnyTopicRunning(topics: readonly BtwTopic[]): boolean {
  return topics.some(isTopicRunning);
}

const INJECT_OPEN = "<inject>";
const INJECT_CLOSE = "</inject>";

/**
 * Splits an answer at the steering prompt omp would send for it: the last opener that has a close
 * after it, paired with the first close after it, so a tag mentioned in prose cannot capture it.
 *
 * shortcut: mirrors omp's `splitBtwInject`, whose module pulls native and Bun-only code into the
 * bundles; import it once omp ships it in a self-contained module.
 *
 * @param answer the answer text as omp sent it
 * @returns the text around the block and the trimmed prompt, or undefined without a closed, non-blank block
 */
export function splitInject(
  answer: string,
): { before: string; prompt: string; after: string } | undefined {
  // Find the last closer, then the last opener before it.
  const lastClose = answer.lastIndexOf(INJECT_CLOSE);
  const open =
    lastClose === -1 ? -1 : answer.lastIndexOf(INJECT_OPEN, lastClose - INJECT_OPEN.length);
  if (open === -1) {
    return undefined;
  }

  // Pair the opener with the first closer after it; a blank block has nothing to send.
  const close = answer.indexOf(INJECT_CLOSE, open + INJECT_OPEN.length);
  const prompt = answer.slice(open + INJECT_OPEN.length, close).trim();
  if (!prompt) {
    return undefined;
  }

  return {
    before: answer.slice(0, open),
    prompt,
    after: answer.slice(close + INJECT_CLOSE.length),
  };
}

// Code is matched first so only prose gets its inject tags escaped.
const CODE_OR_INJECT_TAG = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)|<(\/?inject)>/g;

/**
 * Keeps `<inject>` steering tags literal: the markdown renderer would otherwise drop the
 * unknown tag and let it swallow the markdown after it, so the block would not read as plain text.
 *
 * @param answer the answer text as omp sent it
 * @returns the text with each `<inject>` and `</inject>` outside code escaped for markdown
 */
function keepInjectTags(answer: string): string {
  return answer.replace(CODE_OR_INJECT_TAG, (match, code: string | undefined, tag: string) =>
    code ? match : `\\<${tag}>`,
  );
}

/**
 * Turns one side-question turn into the two messages the transcript components render:
 * the question, with its images, and the answer so far.
 *
 * @param turn one question and its answer
 * @returns the user message and the assistant message of the turn
 */
export function turnMessages(turn: BtwTurn): {
  user: Extract<WireMessage, { role: "user" }>;
  assistant: Extract<WireMessage, { role: "assistant" }>;
} {
  return {
    user: {
      role: "user",
      content: turn.images?.length
        ? [{ type: "text", text: turn.question }, ...turn.images]
        : turn.question,
      timestamp: turn.createdAt,
    },
    assistant: {
      role: "assistant",
      content: turn.answer ? [{ type: "text", text: keepInjectTags(turn.answer) }] : [],
      model: "",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { total: 0 },
      },
      // A failed turn renders its failure the way the transcript renders a failed answer.
      ...(turn.status === "error"
        ? { stopReason: "error" as const, errorMessage: turn.error || l10n.t("Failed") }
        : { stopReason: "stop" as const }),
      timestamp: turn.createdAt,
    },
  };
}

/**
 * Names a turn's status for a badge or status line.
 *
 * @param status the status of the turn
 * @returns the label, or undefined for a complete turn, which needs none
 */
export function statusLabel(status: BtwTurn["status"]): string | undefined {
  switch (status) {
    case "running":
      return l10n.t("Running");
    case "cancelled":
      return l10n.t("Cancelled");
    case "error":
      return l10n.t("Failed");
    case "interrupted":
      return l10n.t("Interrupted");
    case "complete":
      return undefined;
  }
}
