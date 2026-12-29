// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type { AssistantMessage, ToolResultMessage } from "../../../protocol/omp";
import { foldWaits, joinThoughts, layoutWork, messageWorkItems, type WorkItem } from "./work-runs";

const NONE: ReadonlySet<string> = new Set();

/**
 * Builds consecutive tool steps.
 *
 * @param keys the step keys
 * @returns one step per key
 */
function steps(...keys: string[]): WorkItem[] {
  return keys.map((key) => ({ kind: "step", key, icon: "terminal" }));
}

/**
 * Lists the held steps of the run a step belongs to.
 *
 * @param items the turn's items
 * @param key a step of the run
 * @param pinned steps that must stay whole
 * @returns the held keys in order
 */
function held(items: WorkItem[], key: string, pinned = NONE): string[] {
  return layoutWork(items, true, pinned)
    .get(key)!
    .run.held.map((step) => step.key);
}

describe("layoutWork", () => {
  test("holds older steps only when at least two would hide", () => {
    // Six steps hide nothing; a seventh makes two old enough to hold.
    expect(held(steps("a", "b", "c", "d", "e", "f"), "a")).toEqual([]);
    expect(held(steps("a", "b", "c", "d", "e", "f", "g"), "a")).toEqual(["a", "b"]);
  });

  test("never holds a pinned step and keeps it whole", () => {
    // A long run with one old step pinned.
    const items = steps("a", "b", "c", "d", "e", "f", "g", "h");
    const pinned = new Set(["b"]);

    // The pinned step is skipped when holding and stays whole.
    expect(held(items, "a", pinned)).toEqual(["a", "c"]);
    expect(layoutWork(items, true, pinned).get("b")).toMatchObject({
      isHeld: false,
      isWhole: true,
    });
  });

  test("holds a queued step but never a running one, which is a line only in the background", () => {
    // "a" and "b" run, "b" in the background; the others are queued.
    const background: WorkItem = { kind: "step", key: "b", icon: "terminal", jobs: ["j1"] };
    const items = [...steps("a"), background, ...steps("c", "d", "e", "f", "g", "h", "i")];

    // The run is laid out, live and with an answer after it.
    const isRunning = new Set(["a", "b"]);
    for (const work of [items, [...items, { kind: "break" } as const]]) {
      const placements = layoutWork(work, true, NONE, isRunning);

      // Only queued steps are held, and only the call in the foreground is whole.
      expect(placements.get("a")).toMatchObject({ isHeld: false, isWhole: true });
      expect(placements.get("b")).toMatchObject({ isHeld: false, isWhole: false });
      expect(placements.get("c")!.isHeld).toBe(true);
    }
  });

  test("a background command whose call is not loaded is a line too", () => {
    // Only the result is known, because the history starts after the call.
    const result = {
      role: "toolResult",
      toolCallId: "a",
      toolName: "bash",
      content: [],
      details: { async: { state: "running", jobId: "j1", type: "bash" } },
      isError: false,
      timestamp: 1,
    } as ToolResultMessage;
    const items = [...messageWorkItems("row", result, new Map()), ...steps("b")];

    // It is laid out while its job runs.
    const placements = layoutWork(items, true, NONE, new Set(["a"]));

    // It stays in sight as a line.
    expect(placements.get("a")).toMatchObject({ isHeld: false, isWhole: false });
  });

  test("shows only the newest step of a live run whole, and none once an answer follows", () => {
    // A run that is still going is laid out.
    const live = layoutWork(steps("a", "b"), true, NONE);

    // Only its newest step is whole.
    expect([live.get("a")!.isWhole, live.get("b")!.isWhole]).toEqual([false, true]);

    // The same run is laid out with an answer after it.
    const answered = layoutWork([...steps("a", "b"), { kind: "break" }], true, NONE);

    // No step is whole and the run is over.
    expect(answered.get("b")).toMatchObject({ isWhole: false, run: { isLive: false } });
  });

  test("starts a new run after an answer", () => {
    // Two steps with an answer between them are laid out.
    const placements = layoutWork([...steps("a"), { kind: "break" }, ...steps("b")], true, NONE);

    // Each step belongs to its own run, and the second one is live.
    expect(placements.get("a")!.run.id).toBe("a");
    expect(placements.get("b")).toMatchObject({ isFirst: true, run: { id: "b", isLive: true } });
  });
});

describe("foldWaits", () => {
  const command: WorkItem = { kind: "step", key: "run", icon: "terminal", jobs: ["j1"], end: 1 };
  const thought: WorkItem = { kind: "step", key: "t", icon: "thinking", thought: "Hm" };
  const wait = (key: string, jobs: string[], isOpen = false, end?: number): WorkItem => ({
    kind: "step",
    key,
    icon: "clockface",
    wait: { jobs, isOpen },
    start: 2,
    end,
  });
  const keys = (items: readonly WorkItem[]) =>
    items.map((item) => (item.kind === "step" ? item.key : "break"));

  test("a wait belongs to the command just before it, also before omp names its job", () => {
    // The running wait either names the command's job or no job yet.
    for (const running of [wait("w", ["j1"]), wait("w", [], true)]) {
      // The wait follows the command and a thought.
      const flow = foldWaits([command, thought, running], NONE);

      // It folds into the command, which is marked as awaited.
      expect(keys(flow.items)).toEqual(["run", "t"]);
      expect([...flow.awaited]).toEqual(["run"]);
    }

    // The finished wait counts into the command's time.
    const done = foldWaits([command, wait("w", ["j1"], false, 9)], NONE);
    expect(done.items).toMatchObject([{ key: "run", end: 9 }]);
    expect([...done.awaited]).toEqual([]);
  });

  test("a wait sent together with a command belongs to it before and without a background job", () => {
    // A command with no background job starts at the same moment as the wait.
    const sent: WorkItem = { kind: "step", key: "run", icon: "terminal", start: 2 };
    const flow = foldWaits([sent, wait("w", [], true)], NONE);

    // The open wait folds into the command.
    expect(keys(flow.items)).toEqual(["run"]);
    expect([...flow.awaited]).toEqual(["run"]);

    // The command ended in the foreground, so there was nothing to wait for.
    const ended = foldWaits([{ ...sent, end: 5 }, wait("w", [], true, 6)], NONE);
    expect(keys(ended.items)).toEqual(["run"]);

    // A wait for another job, or one sent later, is not the command's.
    expect(keys(foldWaits([sent, wait("w", ["x"])], NONE).items)).toEqual(["run", "w"]);
    const earlier = { ...sent, start: 1, end: 1 };
    expect(keys(foldWaits([earlier, wait("w", [], true)], NONE).items)).toEqual(["run", "w"]);
  });

  test("a wait for other jobs, after an answer, or that failed keeps its own step", () => {
    // A failed wait reports no jobs.
    const failed: WorkItem = { kind: "step", key: "w", icon: "clockface", end: 9 };

    // In each case the wait stays a step of its own.
    expect(keys(foldWaits([command, wait("w", ["j1", "j2"])], NONE).items)).toEqual(["run", "w"]);
    expect(keys(foldWaits([command, { kind: "break" }, wait("w", ["j1"])], NONE).items)).toEqual([
      "run",
      "break",
      "w",
    ]);
    expect(keys(foldWaits([command, failed], NONE).items)).toEqual(["run", "w"]);
  });

  test("a wait that brought nothing new gives way to the next, one with news stays", () => {
    // Two waits for one job are followed by a wait for another.
    const flow = foldWaits(
      [wait("a", ["x"], true, 3), thought, wait("b", ["x"], false, 4), wait("c", ["y"])],
      NONE,
    );

    // Only the first wait, which brought nothing new, is folded away.
    expect(keys(flow.items)).toEqual(["t", "b", "c"]);
    expect([...flow.folded]).toEqual(["a"]);
  });
});

test("thoughts in a row are one step, and new text changes only their block", () => {
  // Thoughts on both sides of a tool call, one of them blank and the last still running.
  const thought = (key: string, text: string): WorkItem => ({
    kind: "step",
    key,
    thought: text,
    icon: "thinking",
  });
  const items = [
    thought("a", "One"),
    ...steps("tool"),
    thought("b", "Two"),
    thought("c", " "),
    thought("d", "Thr"),
  ];

  // Thoughts in a row take one step.
  expect([...layoutWork(items, true, NONE).keys()]).toEqual(["a", "tool", "b"]);

  // Their texts are joined into blocks.
  const blocks = joinThoughts(items, true, new Set(["d"]));

  // The blank text is left out and only the last block is running.
  expect([...blocks]).toEqual([
    ["a", { texts: ["One"], isRunning: false, isNewest: false }],
    ["b", { texts: ["Two", "Thr"], isRunning: true, isNewest: true }],
  ]);

  // The same items keep the map; more text keeps the block it does not touch.
  expect(joinThoughts([...items], true, new Set(["d"]), blocks)).toBe(blocks);
  const grown = joinThoughts(
    [...items.slice(0, -1), thought("d", "Three")],
    true,
    new Set(["d"]),
    blocks,
  );
  expect(grown.get("a")).toBe(blocks.get("a")!);
  expect(grown.get("b")!.texts).toEqual(["Two", "Three"]);
});

test("a run spans messages and lasts from its first call to its last result", () => {
  // Two messages, each with one call, the second opening with blank text, then a reply in prose.
  const message = (timestamp: number, content: AssistantMessage["content"]) =>
    ({ role: "assistant", content, timestamp }) as AssistantMessage;
  const call = (id: string) => ({ type: "toolCall" as const, id, name: "bash", arguments: {} });
  const results = new Map([
    ["one", { timestamp: 3_000 } as ToolResultMessage],
    ["two", { timestamp: 9_200 } as ToolResultMessage],
  ]);
  const items = [
    ...messageWorkItems("m1", message(1_000, [call("one")]), results),
    ...messageWorkItems(
      "m2",
      message(4_000, [{ type: "text", text: "\n\n" }, call("two")]),
      results,
    ),
    ...messageWorkItems("m3", message(9_100, [{ type: "text", text: "Done." }]), results),
  ];

  // The finished turn is laid out and the second call's run is read.
  const { run } = layoutWork(items, false, NONE).get("two")!;

  // One run covers both calls, from the first one to the answer.
  expect(run.id).toBe("one");
  expect(run.durationMs).toBe(8_200);
});
