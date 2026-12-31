// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { HostDelta, SubagentSnapshot } from "../protocol/host-state";
import { SubagentStore } from "./subagent-store";

test("a settled Task result overrides the earlier progress snapshot", () => {
  const deltas: HostDelta[] = [];
  const store = new SubagentStore((delta) => deltas.push(delta));
  const message = {
    role: "toolResult",
    toolName: "task",
    toolCallId: "call-1",
    details: {
      progress: [{ id: "worker", index: 0, agent: "scout", status: "running" }],
      results: [{ id: "worker", index: 0, agent: "scout", exitCode: 0 }],
    },
  };

  store.restoreResult(message);

  expect(store.snapshot()).toEqual([
    { id: "worker", index: 0, agent: "scout", status: "completed", parentToolCallId: "call-1" },
  ]);
  expect(deltas.at(-1)).toEqual({ kind: "subagents", value: store.snapshot() });
});

test("reconciling with an empty live registry aborts restored running workers", () => {
  const store = new SubagentStore(() => {});
  const restored: SubagentSnapshot = { id: "worker", index: 0, agent: "scout", status: "running" };
  store.replace([restored]);

  store.reconcile([]);

  expect(store.snapshot()).toEqual([{ ...restored, status: "aborted" }]);
});

test("keeps a worker's compaction positions until the CLI reports others", () => {
  // Each frame carries the raw field, or leaves it out until the worker's session reports.
  const store = new SubagentStore(() => {});
  const report = (fields: object) => {
    store.applyPayload({ id: "worker", index: 0, agent: "scout", ...fields }, "running");
    return store.snapshot()[0]?.compactionBoundaries;
  };

  // Nothing is known at first, and a frame without the field keeps what was reported.
  const boundaries = { thresholdPercent: 85, speculationPercent: 74 };
  expect(report({})).toBeUndefined();
  expect(report({ compactionBoundaries: boundaries })).toEqual(boundaries);
  expect(report({ compactionBoundaries: { thresholdPercent: "85" } })).toEqual(boundaries);
  expect(report({})).toEqual(boundaries);

  // omp will no longer compact the worker.
  expect(report({ compactionBoundaries: null })).toBeNull();
});

test("keeps the run figures the CLI reports, live or saved", () => {
  // A live progress frame nests the figures; a saved Task result carries them directly.
  const store = new SubagentStore(() => {});
  store.applyPayload(
    {
      index: 0,
      agent: "scout",
      progress: {
        id: "live",
        contextTokens: 4000,
        contextWindow: 100000,
        resolvedModel: "p/m",
        resolvedThinkingLevel: "high",
        cost: "n/a",
      },
    },
    "running",
  );
  store.restoreResult({
    role: "toolResult",
    toolName: "task",
    toolCallId: "task-1",
    details: {
      results: [
        {
          id: "saved",
          index: 1,
          agent: "scout",
          exitCode: 0,
          tokens: 9000,
          durationMs: 1200,
          modelRole: "slow",
        },
      ],
    },
  });

  // Each worker exposes what it reported; a figure of the wrong type is left out.
  const [live, saved] = store.snapshot();
  expect(live).toMatchObject({
    id: "live",
    contextTokens: 4000,
    contextWindow: 100000,
    model: "p/m",
    thinkingLevel: "high",
  });
  expect(live).not.toHaveProperty("cost");
  expect(saved).toMatchObject({
    status: "completed",
    tokens: 9000,
    durationMs: 1200,
    modelRole: "slow",
  });
});

test("takes the model from background-job entries when the Task call saved none", () => {
  // The Task call saves the worker before omp resolves its model; only the job entries carry it.
  const store = new SubagentStore(() => {});
  store.restoreResult({
    role: "toolResult",
    toolName: "task",
    toolCallId: "task-1",
    details: { progress: [{ id: "worker", index: 0, agent: "task", status: "pending" }] },
  });
  store.restoreResult({
    role: "toolResult",
    toolName: "job",
    details: {
      jobs: [
        {
          type: "task",
          id: "worker",
          status: "completed",
          resolvedModel: "p/m",
          resolvedThinkingLevel: "high",
        },
      ],
    },
  });

  expect(store.snapshot()).toMatchObject([
    { id: "worker", status: "completed", model: "p/m", thinkingLevel: "high" },
  ]);
});

test("names the programs a worker's bash call runs and drops them when a frame reports none", () => {
  const store = new SubagentStore(() => {});
  const frame = (currentToolCommands: unknown) => ({
    index: 0,
    agent: "scout",
    progress: { id: "worker", currentToolCommands },
  });

  // Names win over labels, repeats collapse, and malformed entries are skipped.
  store.applyPayload(
    frame([{ name: "rg", label: "rg -n x" }, { label: "sed s/a/b/" }, { name: "rg" }, "junk", {}]),
    "running",
  );
  expect(store.snapshot()[0]?.currentCommands).toBe("rg · sed s/a/b/");

  // The next frame without programs clears the line instead of leaving stale names.
  store.applyPayload(frame(undefined), "running");
  expect(store.snapshot()[0]?.currentCommands).toBeUndefined();
});

test("keeps saved parent and launch rank when live progress and reconciliation omit them", () => {
  const store = new SubagentStore(() => {});
  store.replace([
    { id: "worker", index: 0, agent: "scout", status: "running", parentToolCallId: "saved-task" },
  ]);
  store.restoreHistory([
    {
      role: "assistant",
      content: [{ type: "toolCall", id: "saved-task", name: "task" }],
    },
  ]);

  // A live progress frame has no parent metadata of its own.
  store.applyPayload(
    { index: 0, agent: "scout", progress: { id: "worker", status: "running" } },
    "running",
  );
  expect(store.snapshot()[0]).toMatchObject({ parentToolCallId: "saved-task", launchRank: 0 });

  // Reconciliation must not replace the saved worker with a metadata-poor live snapshot.
  store.reconcile([{ id: "worker", index: 0, agent: "scout", status: "running" }]);
  expect(store.snapshot()[0]).toMatchObject({ parentToolCallId: "saved-task", launchRank: 0 });
});

test("a delayed live progress frame cannot revive a settled Task result", () => {
  const store = new SubagentStore(() => {});
  store.restoreResult({
    role: "toolResult",
    toolName: "task",
    toolCallId: "task-1",
    details: {
      results: [{ id: "worker", index: 0, agent: "scout", exitCode: 0 }],
    },
  });
  store.restoreResult({
    role: "assistant",
    content: [{ type: "toolCall", id: "task-1", name: "task" }],
  });

  // The late invocation supplies the rank without changing the restored result.
  expect(store.snapshot()[0]).toMatchObject({
    status: "completed",
    parentToolCallId: "task-1",
    launchRank: 0,
  });

  // A delayed launch/progress frame may arrive after the saved terminal result.
  store.applyPayload(
    { index: 0, agent: "scout", progress: { id: "worker", status: "running" } },
    "running",
  );

  expect(store.snapshot()[0]).toMatchObject({
    id: "worker",
    status: "completed",
    parentToolCallId: "task-1",
    launchRank: 0,
  });
});
