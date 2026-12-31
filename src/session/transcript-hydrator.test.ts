// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { RpcCommandError } from "../protocol/errors";
import type { HostDelta } from "../protocol/host-state";
import { selectActivePath, selectVisiblePath, TranscriptHydrator } from "./transcript-hydrator";
import { TranscriptStore } from "./transcript-store";

/**
 * Builds a hydrator over a scripted CLI entry history.
 *
 * @param replies one get_entries reply, or an error to throw instead
 * @param collapse whether the extension setting asks to collapse compacted history
 * @returns the hydrator, its store, and published deltas
 */
function buildHydrator(replies: unknown[], collapse = true) {
  const deltas: HostDelta[] = [];
  const restored: unknown[] = [];
  const transcript = new TranscriptStore();
  let call = 0;
  const hydrator = new TranscriptHydrator(
    {
      send: async () => {
        const reply = replies[call++];
        if (reply instanceof Error) {
          throw reply;
        }

        return reply;
      },
    } as never,
    transcript,
    () => false,
    (delta) => deltas.push(delta),
    (messages) => restored.push(...messages),
    () => collapse,
  );

  return { hydrator, transcript, deltas, restored };
}

/** One persisted user entry. */
function userEntry(id: string, parentId: string | null, content: unknown) {
  return {
    type: "message",
    id,
    parentId,
    timestamp: "2026-01-01T00:00:00.000Z",
    message: { role: "user", content, timestamp: 1 },
  };
}

/** One persisted assistant entry. */
function assistantEntry(id: string, parentId: string | null, text: string) {
  return {
    type: "message",
    id,
    parentId,
    timestamp: "2026-01-01T00:00:00.000Z",
    message: { role: "assistant", content: [{ type: "text", text }], timestamp: 1 },
  };
}

/** One persisted tool result entry. */
function toolResultEntry(id: string, parentId: string | null, toolCallId: string) {
  return {
    type: "message",
    id,
    parentId,
    timestamp: "2026-01-01T00:00:00.000Z",
    message: { role: "toolResult", toolCallId, toolName: "read", content: [], timestamp: 1 },
  };
}

/** One persisted compaction entry that keeps the history from `firstKeptEntryId`. */
function compactionEntry(id: string, parentId: string | null, firstKeptEntryId: string) {
  return {
    type: "compaction",
    id,
    parentId,
    timestamp: "2026-01-01T00:00:00.000Z",
    summary: `summary ${id}`,
    firstKeptEntryId,
    tokensBefore: 100,
  };
}

/** A session compacted once: two earlier messages, a kept turn, the compaction, a new turn. */
function compactedSession() {
  return {
    leafId: "u3",
    entries: [
      userEntry("u1", null, "old question"),
      assistantEntry("a1", "u1", "old answer"),
      userEntry("u2", "a1", "kept question"),
      assistantEntry("a2", "u2", "kept answer"),
      compactionEntry("compact", "a2", "u2"),
      userEntry("u3", "compact", "new question"),
    ],
  };
}

test("renders only the CLI's selected path when the session was branched", async () => {
  const { hydrator, transcript } = buildHydrator([
    {
      leafId: "current",
      entries: [
        userEntry("root", null, "start"),
        userEntry("abandoned", "root", "old direction"),
        userEntry("current", "root", "current direction"),
      ],
    },
  ]);

  await hydrator.rehydrate();

  // The abandoned sibling stays on disk but never reaches the transcript.
  expect(transcript.entries.map((entry) => entry.id)).toEqual(["root", "current"]);
});

test("an explicit null leaf renders no transcript instead of file order", async () => {
  const { hydrator, transcript } = buildHydrator([
    { leafId: null, entries: [userEntry("a", null, "one"), userEntry("b", "a", "two")] },
  ]);

  await hydrator.rehydrate();

  expect(transcript.entries).toEqual([]);
});

test("drops entries before the latest reset boundary", async () => {
  const { hydrator, transcript } = buildHydrator([
    {
      leafId: "after",
      entries: [
        userEntry("before", null, "before clear"),
        { type: "reset_boundary", id: "reset", parentId: "before", timestamp: "t" },
        userEntry("after", "reset", "after clear"),
      ],
    },
  ]);

  await hydrator.rehydrate();

  expect(transcript.entries.map((entry) => entry.id)).toEqual(["after"]);
});

test("keeps compacted history, the compaction's method and summary, and the branch summary that explains the path", async () => {
  const { hydrator, restored } = buildHydrator(
    [
      {
        leafId: "after",
        entries: [
          userEntry("before", null, "before compact"),
          {
            type: "compaction",
            id: "compact",
            parentId: "before",
            timestamp: "2026-01-01T00:00:02.000Z",
            summary: "old context",
            method: "handoff",
            tokensBefore: 4200,
          },
          {
            type: "branch_summary",
            id: "summary",
            parentId: "compact",
            timestamp: "2026-01-01T00:00:03.000Z",
            summary: "why this path",
            fromId: "before",
          },
          userEntry("after", "summary", "after compact"),
        ],
      },
    ],
    false,
  );

  await hydrator.rehydrate();

  expect(restored).toMatchObject([
    { role: "user", content: "before compact" },
    { role: "compactionSummary", summary: "old context", method: "handoff", tokensBefore: 4200 },
    { role: "branchSummary", summary: "why this path" },
    { role: "user", content: "after compact" },
  ]);
});

test("skips the empty branch markers omp leaves for discarded turns", async () => {
  // Arrange a path where an empty branch summary sits between two messages.
  const { hydrator, transcript } = buildHydrator([
    {
      leafId: "after",
      entries: [
        userEntry("before", null, "before"),
        {
          type: "branch_summary",
          id: "marker",
          parentId: "before",
          timestamp: "2026-01-01T00:00:01.000Z",
          summary: "",
          fromId: "before",
        },
        userEntry("after", "marker", "after"),
      ],
    },
  ]);

  // Act: rebuild the transcript from that path.
  await hydrator.rehydrate();

  // Assert: only the two messages become rows.
  expect(transcript.entries.map((entry) => entry.id)).toEqual(["before", "after"]);
});

test("stops walking a malformed parent chain instead of inventing order", () => {
  const path = selectActivePath(
    [
      userEntry("a", null, "one"),
      { ...userEntry("b", "missing", "two") },
      { ...userEntry("c", "b", "three") },
    ],
    "c",
  );

  expect(path.map((entry) => entry.id)).toEqual(["b", "c"]);
});

test("keeps persisted user ids as the only branch targets", async () => {
  const { hydrator, transcript } = buildHydrator([
    {
      leafId: "reply",
      entries: [
        userEntry("user-entry", null, "branch from me"),
        {
          type: "message",
          id: "reply",
          parentId: "user-entry",
          timestamp: "2026-01-01T00:00:01.000Z",
          message: { role: "assistant", content: [{ type: "text", text: "hi" }], timestamp: 2 },
        },
      ],
    },
  ]);

  await hydrator.rehydrate();

  expect([...transcript.branchableEntryIds]).toEqual(["user-entry"]);
});

test("restores skill invocations without offering them as branch targets", async () => {
  // The saved path contains a skill invocation followed by a normal user message.
  const { hydrator, transcript } = buildHydrator([
    {
      leafId: "user",
      entries: [
        {
          type: "custom_message",
          id: "skill",
          parentId: null,
          timestamp: "2026-01-01T00:00:00.000Z",
          customType: "skill-prompt",
          attribution: "user",
          display: true,
          content: "expanded skill body",
          details: { name: "review", args: "focus on auth" },
        },
        userEntry("user", "skill", "Fix the bug"),
      ],
    },
  ]);

  // Reopening preserves the visible request without inventing a branch target.
  await hydrator.rehydrate();

  // Only the actual user-message entry is eligible for branching.
  expect(transcript.entries.map((entry) => entry.id)).toEqual(["skill", "user"]);
  expect(transcript.entries[0]).toMatchObject({
    message: { role: "user", content: "/skill:review focus on auth" },
  });
  expect([...transcript.branchableEntryIds]).toEqual(["user"]);
  expect(transcript.needsPersistedUserIds()).toBe(false);
});

test("publishes one replacement carrying the branchable ids", async () => {
  const { hydrator, transcript, deltas } = buildHydrator([
    { leafId: "a", entries: [userEntry("a", null, "only")] },
  ]);

  await hydrator.rehydrate();

  expect(deltas).toEqual([
    { kind: "entriesReplaced", entries: transcript.entries, branchableEntryIds: ["a"] },
    { kind: "skills", value: [] },
  ]);
});

test("a failed history read surfaces to the caller", async () => {
  const { hydrator } = buildHydrator([new RpcCommandError("transport_dead", "gone")]);

  expect(hydrator.rehydrate()).rejects.toThrow("gone");
});

test("collapses to the kept tail, the compaction and later messages, and counts what it hides", async () => {
  const { hydrator, transcript, deltas } = buildHydrator([compactedSession()]);

  await hydrator.rehydrate();

  expect(transcript.entries.map((entry) => entry.id)).toEqual(["u2", "a2", "compact", "u3"]);
  expect(deltas).toMatchObject([
    { kind: "entriesReplaced", earlierHistory: { count: 2, expanded: false, beforeEntryId: "u2" } },
    { kind: "skills", value: [] },
  ]);
});

test("restores state from the history a collapsed view hides", async () => {
  const { hydrator, restored } = buildHydrator([compactedSession()]);

  await hydrator.rehydrate();

  expect(restored).toMatchObject([
    { role: "user", content: "old question" },
    { role: "assistant" },
    { role: "user", content: "kept question" },
    { role: "assistant" },
    { role: "compactionSummary" },
    { role: "user", content: "new question" },
  ]);
});

test("shows the whole history once the reader expands it", async () => {
  const { hydrator, transcript, deltas } = buildHydrator([compactedSession()]);
  transcript.historyExpanded = true;

  await hydrator.rehydrate();

  expect(transcript.entries.map((entry) => entry.id)).toEqual([
    "u1",
    "a1",
    "u2",
    "a2",
    "compact",
    "u3",
  ]);
  expect(deltas).toMatchObject([
    { earlierHistory: { count: 2, expanded: true, beforeEntryId: "u2" } },
    { kind: "skills", value: [] },
  ]);
});

test("keeps the whole history and offers no control when collapsing is turned off", async () => {
  const { hydrator, transcript } = buildHydrator([compactedSession()], false);

  await hydrator.rehydrate();

  expect(transcript.entries).toHaveLength(6);
  expect(transcript.earlierHistory).toBeUndefined();
});

test("collapsing never changes a session that was not compacted", async () => {
  const { hydrator, transcript } = buildHydrator([
    { leafId: "a", entries: [userEntry("a", null, "only")] },
  ]);

  await hydrator.rehydrate();

  expect(transcript.entries.map((entry) => entry.id)).toEqual(["a"]);
  expect(transcript.earlierHistory).toBeUndefined();
});

test("counts only skills loaded after the compaction's kept part, collapsed or not", async () => {
  const skillRead = (id: string, parentId: string, skill: string) => ({
    type: "message",
    id,
    parentId,
    timestamp: "2026-01-01T00:00:00.000Z",
    message: {
      role: "toolResult",
      toolCallId: id,
      toolName: "read",
      content: [{ type: "text", text: `${skill} body` }],
      details: { resolvedPath: `/skills/${skill}/SKILL.md` },
      timestamp: 1,
    },
  });
  const session = () => ({
    leafId: "s2",
    entries: [
      userEntry("u1", null, "old question"),
      skillRead("s1", "u1", "old"),
      userEntry("u2", "s1", "kept question"),
      compactionEntry("compact", "u2", "u2"),
      skillRead("s2", "compact", "new"),
    ],
  });

  for (const collapse of [true, false]) {
    const { hydrator, transcript, deltas } = buildHydrator([session()], collapse);
    transcript.historyExpanded = true;

    await hydrator.rehydrate();

    expect([...transcript.skills.keys()]).toEqual(["new"]);
    expect(deltas.at(-1)).toEqual({ kind: "skills", value: ["new"] });
  }
});

describe("selectVisiblePath", () => {
  const ids = (entries: readonly Record<string, unknown>[]) => entries.map((entry) => entry.id);

  test.each([
    {
      name: "starts at the first kept entry",
      path: [
        userEntry("u1", null, "x"),
        userEntry("u2", "u1", "x"),
        compactionEntry("c", "u2", "u2"),
        userEntry("u3", "c", "x"),
      ],
      visible: ["u2", "c", "u3"],
      earlier: ["u1"],
    },
    {
      name: "starts at the compaction when the kept entry is missing",
      path: [userEntry("u1", null, "x"), compactionEntry("c", "u1", ""), userEntry("u3", "c", "x")],
      visible: ["c", "u3"],
      earlier: ["u1"],
    },
    {
      name: "starts at the compaction when the kept entry lies after it",
      path: [
        userEntry("u1", null, "x"),
        compactionEntry("c", "u1", "u3"),
        userEntry("u3", "c", "x"),
      ],
      visible: ["c", "u3"],
      earlier: ["u1"],
    },
    {
      name: "drops leading tool results whose call is hidden",
      path: [
        assistantEntry("a1", null, "call"),
        toolResultEntry("t1", "a1", "call-1"),
        toolResultEntry("t2", "t1", "call-2"),
        userEntry("u2", "t2", "x"),
        compactionEntry("c", "u2", "t1"),
      ],
      visible: ["u2", "c"],
      earlier: ["a1", "t1", "t2"],
    },
    {
      name: "only the latest compaction counts",
      path: [
        userEntry("u1", null, "x"),
        compactionEntry("c1", "u1", "u1"),
        userEntry("u2", "c1", "x"),
        compactionEntry("c2", "u2", "u2"),
      ],
      visible: ["u2", "c2"],
      earlier: ["u1", "c1"],
    },
    {
      name: "shows a session without compaction as is",
      path: [userEntry("u1", null, "x"), userEntry("u2", "u1", "x")],
      visible: ["u1", "u2"],
      earlier: [],
    },
  ])("$name", ({ path, visible, earlier }) => {
    const result = selectVisiblePath(path, true);

    expect(ids(result.visible)).toEqual([...visible]);
    expect(ids(result.earlier)).toEqual([...earlier]);
  });

  test("keeps the whole path visible when not collapsing, and still reports what would hide", () => {
    const path = [
      userEntry("u1", null, "x"),
      userEntry("u2", "u1", "x"),
      compactionEntry("c", "u2", "u2"),
    ];

    const result = selectVisiblePath(path, false);

    expect(ids(result.visible)).toEqual(["u1", "u2", "c"]);
    expect(ids(result.earlier)).toEqual(["u1"]);
  });
});

test("a job_result entry gives the call that started the job its final output", async () => {
  const call = (id: string, parentId: string, text: string, state: string) => ({
    type: "message",
    id,
    parentId,
    timestamp: "2026-01-01T00:00:00.000Z",
    message: {
      role: "toolResult",
      toolCallId: "tc1",
      toolName: "bash",
      content: [{ type: "text", text }],
      details: { async: { state } },
      isError: false,
      timestamp: 1,
    },
  });
  const jobResult = (id: string, parentId: string, toolCallId: string, text: string) => ({
    type: "custom",
    id,
    parentId,
    timestamp: "2026-01-01T00:00:00.000Z",
    customType: "job_result",
    data: {
      toolCallId,
      toolName: "bash",
      result: {
        content: [{ type: "text", text }],
        details: { async: { state: "completed" } },
        isError: false,
      },
    },
  });
  const { hydrator, transcript } = buildHydrator([
    {
      leafId: "j2",
      entries: [
        userEntry("u1", null, "run the tests"),
        call("r1", "u1", "Started job", "running"),
        jobResult("j1", "r1", "tc1", "12 pass"),
        // A frame for a call that is not on the path is ignored.
        jobResult("j2", "j1", "elsewhere", "unrelated"),
      ],
    },
  ]);

  await hydrator.rehydrate();

  expect(transcript.entries.map((entry) => entry.id)).toEqual(["u1", "r1"]);
  expect(transcript.entries[1]).toMatchObject({
    message: { content: [{ text: "12 pass" }], details: { async: { state: "completed" } } },
  });
});

test("a call whose result a compaction collapsed is not revived by its job's late frames", async () => {
  const { hydrator, transcript } = buildHydrator([
    {
      leafId: "u3",
      entries: [
        userEntry("u1", null, "run the tests"),
        toolResultEntry("r1", "u1", "tc1"),
        userEntry("u2", "r1", "kept question"),
        compactionEntry("compact", "u2", "u2"),
        userEntry("u3", "compact", "new question"),
      ],
    },
  ]);

  await hydrator.rehydrate();
  transcript.apply({
    type: "tool_execution_update",
    toolCallId: "tc1",
    toolName: "bash",
    args: {},
    partialResult: { content: [], details: { async: { state: "running" } } },
  });

  // The collapsed result row is not shown, yet the call stays returned.
  expect(transcript.entries.map((entry) => entry.id)).not.toContain("r1");
  expect(transcript.activeTools.size).toBe(0);
});
