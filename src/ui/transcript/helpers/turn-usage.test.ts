// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { CompletedAssistantMessage, MessageEntry } from "../../../protocol/omp";
import { groupTranscriptTurns } from "./group-transcript-turns";
import { turnUsages } from "./turn-usage";

/**
 * Builds a user prompt sent one second into the session.
 *
 * @param id the entry id
 * @returns the prompt's history entry
 */
function prompt(id: string): MessageEntry {
  const message = { role: "user" as const, content: "Fix it", timestamp: 1_000 };

  return { type: "message", id, parentId: null, timestamp: "", message };
}

/**
 * Builds a reply that used 1,000 new, 500 cache-written, 90,000 cached and 200 output tokens.
 *
 * @param id the entry id
 * @param fields the fields this test cares about
 * @returns the reply's history entry
 */
function reply(id: string, fields: Partial<CompletedAssistantMessage> = {}): MessageEntry {
  const message: CompletedAssistantMessage = {
    role: "assistant",
    content: [{ type: "text", text: "Done." }],
    model: "test",
    stopReason: "stop",
    timestamp: 2_000,
    usage: {
      input: 1_000,
      output: 200,
      cacheRead: 90_000,
      cacheWrite: 500,
      totalTokens: 91_700,
      cost: { total: 0.045 },
    },
    ...fields,
  };

  return { type: "message", id, parentId: null, timestamp: "", message };
}

/**
 * Sums up a transcript.
 *
 * @param entries the history entries
 * @returns the summaries by entry id
 */
function summaries(...entries: MessageEntry[]): Record<string, string> {
  const usages = turnUsages(groupTranscriptTurns(entries, new Set()));

  return Object.fromEntries([...usages].map(([entry, text]) => [entry.id, text]));
}

test("sums every reply of a turn on the one that ends it, without cached tokens", () => {
  // Three replies to one prompt give one summary, on the last reply.
  expect(
    summaries(
      prompt("p"),
      reply("a", { stopReason: "toolUse", completedAt: 50_000 }),
      reply("b", { stopReason: "toolUse", completedAt: 80_000 }),
      reply("c", { completedAt: 100_000 }),
    ),
  ).toEqual({ c: "1m39s · 5.1K tok · $0.14 this turn" });
});

test("a turn still at work has no summary", () => {
  // A reply that stopped to use a tool is not summed up yet.
  expect(summaries(prompt("p"), reply("a", { stopReason: "toolUse" }))).toEqual({});
});

test("a turn whose start is not loaded has no summary, the next one does", () => {
  // Only the reply that follows a loaded prompt is summed up.
  expect(summaries(reply("a"), prompt("p"), reply("b", { completedAt: 3_000 }))).toEqual({
    b: "2.0s · 1.7K tok · $0.04 this turn",
  });
});

test("a second run after one prompt counts alone and shows no time", () => {
  // Each finished reply has its own summary, and only the first has a time.
  expect(
    summaries(prompt("p"), reply("a", { completedAt: 3_000 }), reply("b", { completedAt: 9_000 })),
  ).toEqual({
    a: "2.0s · 1.7K tok · $0.04 this turn",
    b: "1.7K tok · $0.04 this turn",
  });
});

test("leaves out what omp did not report", () => {
  // A small reply whose cost each turn below overrides.
  const usage = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15 };

  // A zero cost is left out, a tiny one is rounded up, and an empty turn has no summary.
  expect(
    summaries(
      prompt("p"),
      reply("free", { usage: { ...usage, cost: { total: 0 } } }),
      prompt("q"),
      reply("cheap", { usage: { ...usage, cost: { total: 0.001 } } }),
      prompt("r"),
      reply("empty", {
        usage: { ...usage, input: 0, output: 0, totalTokens: 0, cost: { total: 0 } },
      }),
    ),
  ).toEqual({ free: "15 tok this turn", cheap: "15 tok · <$0.01 this turn" });
});
