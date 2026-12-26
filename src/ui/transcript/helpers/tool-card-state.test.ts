// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type { SubagentSnapshot } from "../../../protocol/host-state";
import {
  isAwaitingApproval,
  isToolCallDenied,
  toolCardState,
  toolCardStatus,
} from "./tool-card-state";

const worker = (status: SubagentSnapshot["status"]): SubagentSnapshot => ({
  id: status,
  index: 0,
  agent: "scout",
  status,
  task: "Read the contract",
  parentToolCallId: "task-1",
});

describe("toolCardState", () => {
  test("keeps a running worker ahead of terminal workers and the launch result", () => {
    // A Task launch result does not finish the work still running under it.
    const state = toolCardState(
      "task",
      "Started",
      false,
      true,
      true,
      [worker("failed"), worker("aborted"), worker("running")],
      "pending",
    );

    // The parent card continues to report live worker activity.
    expect(state).toBe("running");
    expect(toolCardStatus(state, "task")).toBe("Running");
  });

  test("keeps a failed worker ahead of the successful launch result", () => {
    // A terminal worker failure is more informative than the launch acknowledgement.
    const state = toolCardState(
      "task",
      "Started",
      false,
      false,
      false,
      [worker("aborted"), worker("failed")],
      "running",
    );

    // Failure wins after no worker remains active.
    expect(state).toBe("error");
    expect(toolCardStatus(state, "task")).toBe("Failed");
  });

  test("keeps an aborted worker ahead of the successful launch result", () => {
    // An aborted worker still belongs to the parent after its launch acknowledges submission.
    const state = toolCardState(
      "task",
      "Started",
      false,
      false,
      false,
      [worker("aborted")],
      "running",
    );

    // Aborted remains distinct from failure when no worker is still running.
    expect(state).toBe("interrupted");
    expect(toolCardStatus(state, "task")).toBe("Interrupted");
  });

  test("a command in the background runs until its job ends, and never looks finished before", () => {
    // Reads the card state of a tool whose job is in the given state.
    const state = (job: string, executionState: "pending" | "interrupted", name = "bash") =>
      toolCardState(
        name,
        { content: [], details: { async: { state: job } } },
        false,
        false,
        false,
        [],
        executionState,
      );

    // The card follows the job, during the turn and after it.
    expect(state("running", "pending")).toBe("running");
    expect(state("running", "interrupted")).toBe("running");
    expect(state("completed", "interrupted")).toBe("success");

    // Nobody knows how a lost job ended, and a Task goes by its workers.
    expect(state("lost", "interrupted")).toBe("pending");
    expect(state("running", "pending", "task")).toBe("success");
  });

  test("waits only while an approval has no final result", () => {
    // An approval becomes non-blocking as soon as the result is persisted.
    expect(isAwaitingApproval("approval", undefined)).toBe(true);
    expect(isAwaitingApproval("approval", "completed")).toBe(false);

    // Pending approvals report the shared waiting state and ask uses its specialized label.
    const state = toolCardState("ask", undefined, false, false, true, [], "running");
    expect(state).toBe("waiting");
    expect(toolCardStatus(state, "ask")).toBe("Waiting for answers");
  });

  test("keeps a final result ahead of attention", () => {
    // Attention does not overwrite the persisted completion result.
    const state = toolCardState("bash", "completed", false, true, false, [], "pending");

    // The terminal result remains authoritative without Task workers.
    expect(state).toBe("success");
    expect(toolCardStatus(state, "bash")).toBe("Completed");
  });

  test("uses the execution state when no higher lifecycle source applies", () => {
    // Calls without a result, worker, or human request retain their source lifecycle state.
    const state = toolCardState("bash", undefined, false, false, false, [], "interrupted");

    // The shell exposes interruption instead of inventing completion.
    expect(state).toBe("interrupted");
  });

  test("recognizes only the exact persisted denial error", () => {
    // The wrapper persists this exact text for a user-denied call.
    expect(isToolCallDenied("Tool call denied by user: bash", true, "bash")).toBe(true);

    // Other errors and successful text must retain their ordinary presentation.
    expect(isToolCallDenied("Tool call denied by user: bash\nmore", true, "bash")).toBe(false);
    expect(isToolCallDenied("Tool call denied by user: bash", false, "bash")).toBe(false);
  });
});
