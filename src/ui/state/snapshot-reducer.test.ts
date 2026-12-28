// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { btwTopic, readySnapshot } from "../../../test/fixtures/host-state";
import type { SessionEntry } from "../../protocol/omp";
import { applyDelta } from "./snapshot-reducer";

const snapshot = readySnapshot({ connectionState: "dead", connectionError: "lost" });

describe("applyDelta", () => {
  test("clears connection failure details without mutating the old snapshot", () => {
    const next = applyDelta(snapshot, { kind: "connectionState", value: "ready" });
    expect(next.connectionError).toBeUndefined();
    expect(snapshot.connectionError).toBe("lost");
    expect(next.entries).toBe(snapshot.entries);
  });

  test("replacing entries clears state belonging to the old transcript", () => {
    const previous = {
      ...snapshot,
      streamingMessage: { role: "user", content: "x", timestamp: 1 } as const,
      activeTools: [{ toolCallId: "a", name: "tool", args: {} }],
    };
    const next = applyDelta(previous, {
      kind: "entriesReplaced",
      entries: [],
      branchableEntryIds: [],
    });
    expect(next.streamingMessage).toBeUndefined();
    expect(next.activeTools).toEqual([]);
    expect(previous.activeTools).toHaveLength(1);
    expect(previous.streamingMessage).toBeDefined();
  });

  test("a replacement without the earlier-history control removes the previous one", () => {
    const previous = { ...snapshot, earlierHistory: { count: 3, expanded: false } };

    const next = applyDelta(previous, {
      kind: "entriesReplaced",
      entries: [],
      branchableEntryIds: [],
    });

    expect(next.earlierHistory).toBeUndefined();
  });

  test("side questions replace the previous topics", () => {
    const topics = [btwTopic()];

    const next = applyDelta(snapshot, { kind: "btwTopics", value: topics });

    expect(next.btwTopics).toBe(topics);
    expect(snapshot.btwTopics).toEqual([]);
  });

  test("one side-question topic replaces its copy in place and a new one goes in newest first", () => {
    const older = btwTopic({ id: "older", createdAt: 1 });
    const newer = btwTopic({ id: "newer", createdAt: 3 });
    const listed = { ...snapshot, btwTopics: [newer, older] };
    const updated = btwTopic({ id: "older", createdAt: 1, answer: "More" });
    const middle = btwTopic({ id: "middle", createdAt: 2 });

    const replaced = applyDelta(listed, { kind: "btwTopic", value: updated });
    const inserted = applyDelta(replaced, { kind: "btwTopic", value: middle });

    expect(replaced.btwTopics).toEqual([newer, updated]);
    expect(replaced.btwTopics[0]).toBe(newer);
    expect(inserted.btwTopics).toEqual([newer, middle, updated]);
    expect(listed.btwTopics).toEqual([newer, older]);
  });

  test("the open side-question topic opens and closes", () => {
    const open = applyDelta(snapshot, { kind: "btwOpenTopic", value: "topic-1" });

    expect(open.btwOpenTopicId).toBe("topic-1");
    expect(
      applyDelta(open, { kind: "btwOpenTopic", value: undefined }).btwOpenTopicId,
    ).toBeUndefined();
  });

  test("a subagent plan change updates the open view and is ignored once it closed", () => {
    // An open subagent view without a plan.
    const open = {
      ...snapshot,
      subagentView: {
        path: ["Explore"],
        available: true,
        entries: [],
        activeTools: [],
        senders: {},
      },
    };
    const phases = [{ name: "Work", tasks: [{ content: "task 1", status: "pending" as const }] }];

    // Apply the plan to the open view and to a closed one.
    const next = applyDelta(open, { kind: "subagentTodoPhases", value: phases });
    const closed = applyDelta(snapshot, { kind: "subagentTodoPhases", value: phases });

    // Only the open view takes the plan.
    expect(next.subagentView?.todoPhases).toBe(phases);
    expect(closed).toBe(snapshot);
  });
});

test("a replaced subagent entry changes only that row of the open view", () => {
  // The view shows two rows.
  const row = (id: string, text: string) =>
    ({ type: "message", id, message: { role: "user", content: text } }) as unknown as SessionEntry;
  const view = {
    path: ["Explore"],
    available: true,
    entries: [row("a", "old"), row("b", "keep")],
    activeTools: [],
    senders: {},
  };
  const previous = readySnapshot({ subagentView: view });

  // One of them gets new content.
  const next = applyDelta(previous, { kind: "subagentEntryReplaced", entry: row("a", "new") });

  // The other keeps its identity, and the main transcript is untouched.
  expect(next.subagentView?.entries).toEqual([row("a", "new"), row("b", "keep")]);
  expect(next.subagentView?.entries[1]).toBe(view.entries[1]!);
  expect(next.entries).toBe(previous.entries);
});

describe("applyDelta entryReplaced", () => {
  test("swaps only the entry with that id, without mutating the old snapshot", () => {
    const row = (id: string, text: string): SessionEntry => ({
      type: "message",
      id,
      parentId: null,
      timestamp: "2026-01-01T00:00:00.000Z",
      message: {
        role: "toolResult",
        toolCallId: id,
        toolName: "bash",
        content: [{ type: "text", text }],
        isError: false,
        timestamp: 1,
      },
    });
    const previous = readySnapshot({ entries: [row("a", "old"), row("b", "keep")] });

    const next = applyDelta(previous, { kind: "entryReplaced", entry: row("a", "new") });

    expect(next.entries).toEqual([row("a", "new"), row("b", "keep")]);
    expect(next.entries[1]).toBe(previous.entries[1]!);
    expect(previous.entries[0]).toEqual(row("a", "old"));
  });
});
