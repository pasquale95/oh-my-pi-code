// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { fakeLogger } from "../../test/fakes/logger";
import { btwTopic } from "../../test/fixtures/host-state";
import { decodeOmpEvent } from "./events";

const turn = { question: "More?", answer: "Yes", status: "complete", createdAt: 2, updatedAt: 3 };

test("a side-question delta needs a topic id and text", () => {
  const logger = fakeLogger();

  expect(decodeOmpEvent({ type: "btw_delta", recordId: "t", delta: "x" }, logger)).toBeDefined();
  expect(decodeOmpEvent({ type: "btw_delta", recordId: "t" }, logger)).toBeUndefined();
  expect(decodeOmpEvent({ type: "btw_delta", recordId: 1, delta: "x" }, logger)).toBeUndefined();
});

test("a side-question record accepts every status and follow-up turns", () => {
  const logger = fakeLogger();

  for (const status of ["running", "complete", "cancelled", "error", "interrupted"]) {
    const record = { ...btwTopic({ error: "boom" }), status, followUps: [turn] };
    expect(decodeOmpEvent({ type: "btw_record", record }, logger)).toBeDefined();
  }
});

test("a malformed side-question record is dropped", () => {
  const logger = fakeLogger();
  const bad = [
    { ...btwTopic(), status: "paused" },
    { ...btwTopic(), id: undefined },
    { ...btwTopic(), createdAt: "now" },
    { ...btwTopic(), question: undefined },
    { ...btwTopic(), followUps: "none" },
    { ...btwTopic(), followUps: [{ ...turn, answer: 1 }] },
  ];

  for (const record of bad) {
    expect(decodeOmpEvent({ type: "btw_record", record }, logger)).toBeUndefined();
  }
  expect(decodeOmpEvent({ type: "btw_record" }, logger)).toBeUndefined();
});

test("a loop frame carries a state the dock can show, or null once the loop ends", () => {
  const logger = fakeLogger();
  const count = { kind: "iterations", initial: 10, remaining: 3 };
  const time = { kind: "duration", durationMs: 1000, deadlineMs: 2000 };
  const condition = { command: "bun test", until: true };

  // An ended loop and every shape omp writes pass.
  for (const loop of [
    null,
    { state: "waiting" },
    { state: "running", limit: count, condition },
    { state: "paused", limit: time },
  ]) {
    expect(decodeOmpEvent({ type: "loop_updated", loop }, logger)).toBeDefined();
  }

  // A missing or unknown shape is dropped.
  for (const loop of [
    undefined,
    { state: "idle" },
    { state: "running", limit: { kind: "iterations", initial: 10 } },
    { state: "running", limit: { kind: "duration", durationMs: 1000 } },
    { state: "running", limit: { kind: "duration", deadlineMs: 2000 } },
    { state: "running", condition: { command: "bun test" } },
  ]) {
    expect(decodeOmpEvent({ type: "loop_updated", loop }, logger)).toBeUndefined();
  }
});

test("a pause frame says whether omp is paused", () => {
  const logger = fakeLogger();

  for (const paused of [true, false]) {
    expect(decodeOmpEvent({ type: "paused_changed", paused }, logger)).toBeDefined();
  }
  expect(decodeOmpEvent({ type: "paused_changed" }, logger)).toBeUndefined();
  expect(decodeOmpEvent({ type: "paused_changed", paused: "yes" }, logger)).toBeUndefined();
});

test("a goal frame carries a goal the dock can show, or null without one", () => {
  const logger = fakeLogger();
  const goal = {
    id: "g",
    objective: "Fix it",
    status: "active",
    tokensUsed: 10,
    timeUsedSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
  };
  const frame = (changes: object) => ({
    type: "goal_updated",
    goal,
    state: { enabled: true, mode: "active", goal: { ...goal, ...changes } },
  });

  // No goal, and every status with or without a budget, pass.
  expect(decodeOmpEvent({ type: "goal_updated", goal: null }, logger)).toBeDefined();
  for (const status of ["active", "paused", "budget-limited", "complete", "dropped"]) {
    expect(decodeOmpEvent(frame({ status, tokenBudget: 100 }), logger)).toBeDefined();
  }

  // A goal without its state, or with a field the dock cannot show, is dropped.
  expect(decodeOmpEvent({ type: "goal_updated", goal }, logger)).toBeUndefined();
  for (const changes of [
    { status: "idle" },
    { objective: 1 },
    { tokensUsed: "10" },
    { tokenBudget: "100" },
  ]) {
    expect(decodeOmpEvent(frame(changes), logger)).toBeUndefined();
  }
});

test("a notice may name its source, which must be text", () => {
  const logger = fakeLogger();
  const notice = { type: "notice", level: "error", message: "Could not save" };

  expect(decodeOmpEvent({ ...notice, source: "btw-history" }, logger)).toBeDefined();
  expect(decodeOmpEvent(notice, logger)).toBeDefined();
  expect(decodeOmpEvent({ ...notice, source: 1 }, logger)).toBeUndefined();
});

test("dictation frames need a capture id and their text, and a state omp writes", () => {
  const logger = fakeLogger();

  // Well-formed frames pass.
  expect(
    decodeOmpEvent({ type: "dictation_state", captureId: "c", state: "recording" }, logger),
  ).toBeDefined();
  expect(
    decodeOmpEvent({ type: "dictation_transcript", captureId: "c", text: "hi" }, logger),
  ).toBeDefined();
  expect(
    decodeOmpEvent({ type: "dictation_end", captureId: "c", text: "", error: "boom" }, logger),
  ).toBeDefined();
  expect(
    decodeOmpEvent({ type: "dictation_levels", captureId: "c", level: 0.05 }, logger),
  ).toBeDefined();
  expect(decodeOmpEvent({ type: "todo_updated", phases: [] }, logger)).toBeDefined();

  // A frame the store could misread is dropped.
  expect(
    decodeOmpEvent({ type: "dictation_state", captureId: "c", state: "idle" }, logger),
  ).toBeUndefined();
  expect(decodeOmpEvent({ type: "dictation_transcript", captureId: "c" }, logger)).toBeUndefined();
  expect(
    decodeOmpEvent({ type: "dictation_levels", captureId: "c", level: "x" }, logger),
  ).toBeUndefined();
  expect(
    decodeOmpEvent({ type: "dictation_levels", captureId: "c", level: Number.NaN }, logger),
  ).toBeUndefined();
  expect(decodeOmpEvent({ type: "todo_updated", phases: "x" }, logger)).toBeUndefined();
  expect(
    decodeOmpEvent({ type: "dictation_end", captureId: 1, text: "hi" }, logger),
  ).toBeUndefined();
  expect(
    decodeOmpEvent({ type: "dictation_end", captureId: "c", text: "hi", error: 1 }, logger),
  ).toBeUndefined();
});

test("advisor catch-up start requires a list of advisor names and end accepts its bare frame", () => {
  const logger = fakeLogger();

  // Named advisors, the empty list for the default advisor, and the end frame pass.
  expect(
    decodeOmpEvent({ type: "advisor_catchup_start", advisors: ["security", "perf"] }, logger),
  ).toBeDefined();
  expect(decodeOmpEvent({ type: "advisor_catchup_start", advisors: [] }, logger)).toBeDefined();
  expect(decodeOmpEvent({ type: "advisor_catchup_end" }, logger)).toBeDefined();

  // Missing or non-string advisor lists are dropped before reaching session state.
  expect(decodeOmpEvent({ type: "advisor_catchup_start" }, logger)).toBeUndefined();
  expect(
    decodeOmpEvent({ type: "advisor_catchup_start", advisors: "security" }, logger),
  ).toBeUndefined();
  expect(
    decodeOmpEvent({ type: "advisor_catchup_start", advisors: ["security", 1] }, logger),
  ).toBeUndefined();
});

test("a select request accepts optional approval flags and call ids, dropping malformed ones", () => {
  // Build a minimal valid select UI request to vary optional approval fields on.
  const logger = fakeLogger();
  const base = {
    type: "extension_ui_request",
    method: "select",
    id: "req-1",
    title: "Allow tool: bash",
    options: ["Approve", "Deny"],
  };

  // Plain selects and approvals with optional string call ids pass.
  expect(decodeOmpEvent(base, logger)).toBeDefined();
  expect(
    decodeOmpEvent(
      { ...base, approval: true, toolCallId: "inner", parentToolCallId: "eval-1" },
      logger,
    ),
  ).toBeDefined();
  expect(
    decodeOmpEvent({ ...base, approval: true, planFilePath: "/home/me/PLAN.md" }, logger),
  ).toBeDefined();

  // Non-boolean approval markers or non-string call ids are rejected at the boundary.
  expect(decodeOmpEvent({ ...base, approval: "yes" }, logger)).toBeUndefined();
  expect(decodeOmpEvent({ ...base, approval: true, toolCallId: 42 }, logger)).toBeUndefined();
  expect(
    decodeOmpEvent({ ...base, approval: true, parentToolCallId: null }, logger),
  ).toBeUndefined();
  expect(
    decodeOmpEvent({ ...base, approval: true, planFilePath: { path: "/x" } }, logger),
  ).toBeUndefined();
});
