// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type { AssistantMessage, ToolResultMessage } from "../../../protocol/omp";
import { formatWorkTime, layoutWork, messageWorkItems, type WorkItem } from "./work-runs";

const NONE: ReadonlySet<string> = new Set();

/**
 * Builds consecutive tool steps.
 *
 * @param keys the step keys
 * @returns one step per key
 */
function steps(...keys: string[]): WorkItem[] {
  return keys.map((key) => ({ kind: "step", key, isThought: false, icon: "terminal" }));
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
    expect(held(steps("a", "b", "c", "d", "e", "f"), "a")).toEqual([]);
    expect(held(steps("a", "b", "c", "d", "e", "f", "g"), "a")).toEqual(["a", "b"]);
  });

  test("never holds a pinned step and keeps it whole", () => {
    const items = steps("a", "b", "c", "d", "e", "f", "g", "h");
    const pinned = new Set(["b"]);
    expect(held(items, "a", pinned)).toEqual(["a", "c"]);
    expect(layoutWork(items, true, pinned).get("b")).toMatchObject({
      isHeld: false,
      isWhole: true,
    });
  });

  test("shows only the newest step of a live run whole, and none once an answer follows", () => {
    const live = layoutWork(steps("a", "b"), true, NONE);
    expect([live.get("a")!.isWhole, live.get("b")!.isWhole]).toEqual([false, true]);

    const answered = layoutWork([...steps("a", "b"), { kind: "break" }], true, NONE);
    expect(answered.get("b")).toMatchObject({ isWhole: false, run: { isLive: false } });
  });

  test("starts a new run after an answer", () => {
    const placements = layoutWork([...steps("a"), { kind: "break" }, ...steps("b")], true, NONE);
    expect(placements.get("a")!.run.id).toBe("a");
    expect(placements.get("b")).toMatchObject({ isFirst: true, run: { id: "b", isLive: true } });
  });
});

test("a run spans messages and lasts from its first call to its last result", () => {
  // Two messages, each with one call, then a reply that opens with blank text and ends in prose.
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
  const { run } = layoutWork(items, false, NONE).get("two")!;
  expect(run.id).toBe("one");
  expect(run.durationMs).toBe(8_200);
  expect(formatWorkTime(run.durationMs!)).toBe("8.2s");
  expect(formatWorkTime(72_000)).toBe("1m12s");
});
