// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type { SessionEntry } from "../../../protocol/omp";
import { correlateToolResults } from "./correlate-tool-results";

function toolResultEntry(id: string, toolCallId: string): SessionEntry {
  return {
    type: "message",
    id,
    parentId: null,
    timestamp: "t",
    message: {
      role: "toolResult",
      toolCallId,
      toolName: "bash",
      content: [],
      isError: false,
      timestamp: 1,
    },
  };
}

function userEntry(id: string): SessionEntry {
  return {
    type: "message",
    id,
    parentId: null,
    timestamp: "t",
    message: { role: "user", content: "hi", timestamp: 1 },
  };
}

describe("correlateToolResults", () => {
  test("maps toolCallId to its toolResult message", () => {
    const results = correlateToolResults([toolResultEntry("e1", "tc1")]);
    expect(results.get("tc1")).toMatchObject({ role: "toolResult", toolCallId: "tc1" });
  });

  test("ignores non-message and non-toolResult entries", () => {
    const results = correlateToolResults([
      userEntry("e1"),
      { type: "model_change", id: "e2", parentId: null, timestamp: "t", model: "m" },
    ]);
    expect(results.size).toBe(0);
  });

  test("handles multiple distinct tool calls", () => {
    const results = correlateToolResults([
      toolResultEntry("e1", "tc1"),
      toolResultEntry("e2", "tc2"),
    ]);
    expect(results.size).toBe(2);
    expect(results.has("tc1")).toBe(true);
    expect(results.has("tc2")).toBe(true);
  });

  test("returns an empty map for an empty entry list", () => {
    expect(correlateToolResults([]).size).toBe(0);
  });

  test("a later entry for the same toolCallId overwrites an earlier one", () => {
    const results = correlateToolResults([
      toolResultEntry("e1", "tc1"),
      toolResultEntry("e2", "tc1"),
    ]);
    expect(results.size).toBe(1);
    expect(results.get("tc1")).toMatchObject({ toolCallId: "tc1" });
  });
});
