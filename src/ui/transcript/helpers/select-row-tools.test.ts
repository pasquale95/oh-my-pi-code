// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { createElement } from "react";
import type { ActiveToolSnapshot, SubagentSnapshot } from "../../../protocol/host-state";
import type { ToolResultMessage, WireMessage } from "../../../protocol/omp";
import { selectRowTools, type RowTools } from "./select-row-tools";

const message: WireMessage = {
  role: "assistant",
  content: [
    { type: "toolCall", id: "first", name: "task", arguments: {} },
    { type: "text", text: "Working" },
    { type: "toolCall", id: "second", name: "task", arguments: {} },
  ],
  model: "model",
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } },
  stopReason: "toolUse",
  timestamp: 1,
};
const result: ToolResultMessage = {
  role: "toolResult",
  toolCallId: "first",
  toolName: "task",
  content: [],
  isError: false,
  timestamp: 1,
};
const secondResult = { ...result, toolCallId: "second" };
const otherResult = { ...result, toolCallId: "other" };
const approval = createElement("button", null, "Approve");
const active: ActiveToolSnapshot = { toolCallId: "first", name: "task", args: {} };
const secondActive = { ...active, toolCallId: "second" };
const worker: SubagentSnapshot = {
  id: "worker-first",
  index: 0,
  agent: "scout",
  status: "running",
  parentToolCallId: "first",
};
const secondWorker = { ...worker, id: "worker-second", index: 1, parentToolCallId: "second" };
const otherWorker = { ...worker, id: "worker-other", parentToolCallId: "other" };
const orphanWorker = { ...worker, id: "worker-orphan", parentToolCallId: undefined };
const selected: RowTools = {
  toolResults: new Map([
    ["first", result],
    ["second", secondResult],
  ]),
  toolApprovals: new Map([
    ["first", approval],
    ["second", undefined],
  ]),
  activeTools: new Map([
    ["first", active],
    ["second", secondActive],
  ]),
  subagents: [worker, secondWorker],
};
const resources: RowTools = {
  toolResults: new Map([...selected.toolResults, ["other", otherResult]]),
  toolApprovals: new Map([...selected.toolApprovals, ["other", approval]]),
  activeTools: new Map([...selected.activeTools, ["other", { ...active, toolCallId: "other" }]]),
  subagents: [worker, otherWorker, secondWorker, orphanWorker],
};
const replacedResult = { ...result };
const replacedApproval = createElement("button", null, "Approve");
const replacedActive = { ...active };
const replacedWorker = { ...worker };
const empty: RowTools = {
  toolResults: new Map(),
  toolApprovals: new Map(),
  activeTools: new Map(),
  subagents: [],
};
const cases: {
  name: string;
  message?: WireMessage;
  updates: Partial<RowTools>;
  expected: Partial<RowTools>;
}[] = [
  { name: "unchanged resources", updates: {}, expected: {} },
  {
    name: "unrelated resource changes",
    updates: {
      toolResults: new Map([...resources.toolResults, ["other", { ...otherResult }]]),
      toolApprovals: new Map([...resources.toolApprovals, ["other", replacedApproval]]),
      activeTools: new Map([...resources.activeTools, ["other", { ...active }]]),
      subagents: [{ ...orphanWorker }, worker, { ...otherWorker }, secondWorker],
    },
    expected: {},
  },
  { name: "unrelated resource removals", updates: selected, expected: {} },
  {
    name: "result reference changes",
    updates: { toolResults: new Map([...resources.toolResults, ["first", replacedResult]]) },
    expected: {
      toolResults: new Map([
        ["first", replacedResult],
        ["second", secondResult],
      ]),
    },
  },
  {
    name: "result removal",
    updates: { toolResults: new Map([["second", secondResult]]) },
    expected: { toolResults: new Map([["second", secondResult]]) },
  },
  {
    name: "approval reference changes",
    updates: { toolApprovals: new Map([...resources.toolApprovals, ["first", replacedApproval]]) },
    expected: {
      toolApprovals: new Map([
        ["first", replacedApproval],
        ["second", undefined],
      ]),
    },
  },
  {
    name: "undefined approval removal",
    updates: { toolApprovals: new Map([["first", approval]]) },
    expected: { toolApprovals: new Map([["first", approval]]) },
  },
  {
    name: "active tool reference changes",
    updates: { activeTools: new Map([...resources.activeTools, ["first", replacedActive]]) },
    expected: {
      activeTools: new Map([
        ["first", replacedActive],
        ["second", secondActive],
      ]),
    },
  },
  {
    name: "active tool removal",
    updates: { activeTools: new Map([["second", secondActive]]) },
    expected: { activeTools: new Map([["second", secondActive]]) },
  },
  {
    name: "worker reference changes",
    updates: { subagents: [replacedWorker, otherWorker, secondWorker] },
    expected: { subagents: [replacedWorker, secondWorker] },
  },
  {
    name: "worker order changes",
    updates: { subagents: [secondWorker, otherWorker, worker] },
    expected: { subagents: [secondWorker, worker] },
  },
  {
    name: "worker removal",
    updates: { subagents: [otherWorker, secondWorker] },
    expected: { subagents: [secondWorker] },
  },
  { name: "all relevant resources removed", updates: empty, expected: empty },
  {
    name: "standalone tool result",
    message: secondResult,
    updates: {},
    expected: {
      toolResults: new Map([["second", secondResult]]),
      toolApprovals: new Map([["second", undefined]]),
      activeTools: new Map([["second", secondActive]]),
      subagents: [secondWorker],
    },
  },
  ...(["user", "developer"] as const).map((role) => ({
    name: `${role} messages have no tools`,
    message: { role, content: "first second", timestamp: 1 },
    updates: {},
    expected: empty,
  })),
];

test.each(cases)("selectRowTools: $name", ({ message: nextMessage, updates, expected }) => {
  // Start with two tool calls and resources belonging to other rows as well.
  const previous = selectRowTools(
    message,
    resources.toolResults,
    resources.toolApprovals,
    resources.activeTools,
    resources.subagents,
  );
  const nextResources = { ...resources, ...updates };
  const wanted = { ...selected, ...expected };

  // Select again using the prior row selection, just as the transcript does.
  const next = selectRowTools(
    nextMessage ?? message,
    nextResources.toolResults,
    nextResources.toolApprovals,
    nextResources.activeTools,
    nextResources.subagents,
    previous,
  );

  // Only changed selected resources invalidate the row or its individual fields.
  expect(next === previous).toBe(Object.keys(expected).length === 0);
  for (const field of ["toolResults", "toolApprovals", "activeTools", "subagents"] as const) {
    expect(next[field] === previous[field]).toBe(!(field in expected));
  }
  for (const field of ["toolResults", "toolApprovals", "activeTools"] as const) {
    expect([...next[field].keys()]).toEqual([...wanted[field].keys()]);
    for (const [id, value] of wanted[field]) {
      expect(next[field].get(id)).toBe(value);
    }
  }
  expect(next.subagents.length).toBe(wanted.subagents.length);
  wanted.subagents.forEach((subagent, index) => expect(next.subagents[index]).toBe(subagent));
});

test("shares an empty selection across tool-free messages without a previous selection", () => {
  // Distinct plain messages can reuse the same empty resources even on their first render.
  const messages: WireMessage[] = [
    { role: "user", content: "Hello", timestamp: 1 },
    { role: "developer", content: "Continue", timestamp: 1 },
    { ...message, content: [{ type: "text", text: "Hello" }] },
  ];

  // Select each row independently rather than supplying a previous row selection.
  const selections = messages.map((plainMessage) =>
    selectRowTools(
      plainMessage,
      resources.toolResults,
      resources.toolApprovals,
      resources.activeTools,
      resources.subagents,
    ),
  );

  // Tool-free rows share their empty object and all resource fields.
  expect(selections[1]).toBe(selections[0]);
  expect(selections[2]).toBe(selections[0]);
  expect(selections[0]).toEqual(empty);
});
