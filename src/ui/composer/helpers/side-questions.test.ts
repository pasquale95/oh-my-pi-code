// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type { BtwTopic, BtwTurn } from "../../../protocol/omp";
import {
  isAnyTopicRunning,
  isTopicRunning,
  latestTurn,
  splitInject,
  statusLabel,
  topicTurns,
  turnMessages,
} from "./side-questions";

function turn(question: string, status: BtwTurn["status"] = "complete"): BtwTurn {
  return { question, answer: `answer to ${question}`, status, createdAt: 1, updatedAt: 2 };
}

function topic(id: string, status: BtwTurn["status"], followUps?: BtwTurn[]): BtwTopic {
  return { ...turn(`q ${id}`, status), id, leafId: null, followUps };
}

describe("side-question helpers", () => {
  test("the latest turn is the last follow-up, else the opening turn", () => {
    // A topic with follow-ups is on its last one.
    const asked = topic("a", "complete", [turn("one"), turn("two")]);
    expect(latestTurn(asked).question).toBe("two");
    expect(topicTurns(asked).map((entry) => entry.question)).toEqual(["q a", "one", "two"]);

    // A topic without follow-ups is on its opening turn.
    expect(latestTurn(topic("b", "complete")).question).toBe("q b");
    expect(topicTurns(topic("b", "complete"))).toHaveLength(1);
  });

  test("a topic runs when its latest turn runs, not its opening one", () => {
    // A running follow-up makes the topic run; a finished one after a running opening turn does not.
    expect(isTopicRunning(topic("a", "complete", [turn("one", "running")]))).toBe(true);
    expect(isTopicRunning(topic("b", "running", [turn("one")]))).toBe(false);
    expect(isTopicRunning(topic("c", "running"))).toBe(true);
  });

  test("any topic running looks across all topics", () => {
    // One running topic among finished ones, and none.
    expect(isAnyTopicRunning([topic("a", "complete"), topic("b", "running")])).toBe(true);
    expect(isAnyTopicRunning([topic("a", "error"), topic("b", "cancelled")])).toBe(false);
    expect(isAnyTopicRunning([])).toBe(false);
  });

  test("a turn becomes a user message and an assistant message", () => {
    // The question is the user text; the answer is one text part.
    const { user, assistant } = turnMessages(turn("why"));
    expect(user).toMatchObject({ role: "user", content: "why", timestamp: 1 });
    expect(assistant).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "answer to why" }],
    });

    // An empty answer has no parts, and question images ride along as content.
    const image = { type: "image", data: "AA==", mimeType: "image/png" } as const;
    const pending = turnMessages({ ...turn("look", "running"), answer: "", images: [image] });
    expect(pending.assistant.content).toEqual([]);
    expect(pending.user.content).toEqual([{ type: "text", text: "look" }, image]);
  });

  test("a failed turn carries its failure as the answer's error", () => {
    // The error text, else a generic failure, becomes the assistant error.
    expect(
      turnMessages({ ...turn("why", "error"), error: "rate limited" }).assistant,
    ).toMatchObject({ stopReason: "error", errorMessage: "rate limited" });
    expect(turnMessages(turn("why", "error")).assistant.errorMessage).toBe("Failed");
    expect(turnMessages(turn("why")).assistant).toMatchObject({ stopReason: "stop" });
    expect(turnMessages(turn("why")).assistant.errorMessage).toBeUndefined();
  });

  test("an answer splits at its last closed steering block, which a mentioned tag cannot capture", () => {
    // Prose mentions the opener before the block, and a closer after it.
    expect(splitInject("Use <inject> tags. <inject> run it </inject> done </inject>")).toEqual({
      before: "Use <inject> tags. ",
      prompt: "run it",
      after: " done </inject>",
    });

    // Of two blocks the last one wins.
    expect(splitInject("<inject>a</inject><inject>b</inject>")?.prompt).toBe("b");
  });

  test("an answer without a closed, non-blank block has no steering prompt", () => {
    expect(splitInject("plain answer")).toBeUndefined();
    expect(splitInject("<inject>still streaming")).toBeUndefined();
    expect(splitInject("stray </inject>")).toBeUndefined();
    expect(splitInject("<inject>  \n </inject>")).toBeUndefined();
  });

  test("every status but complete has a label", () => {
    // A complete turn shows no badge; the others name themselves.
    expect(statusLabel("complete")).toBeUndefined();
    expect(statusLabel("running")).toBe("Running");
    expect(statusLabel("error")).toBe("Failed");
  });
});
