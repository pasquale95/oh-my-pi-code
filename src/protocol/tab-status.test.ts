// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { HostSnapshot } from "./host-state";
import { tabStatus } from "./tab-status";

/** Builds the part of a snapshot the status reads, idle unless overridden. */
function state(overrides: Partial<HostSnapshot> = {}): HostSnapshot {
  return {
    connectionState: "ready",
    isStreaming: false,
    pendingApprovals: [],
    pendingGenericRequests: [],
    ...overrides,
  } as unknown as HostSnapshot;
}

test("a connected conversation with nothing running is idle", () => {
  expect(tabStatus(state())).toBe("idle");
});

test("a turn, a compaction or a connection still coming up is running", () => {
  expect(tabStatus(state({ isStreaming: true }))).toBe("running");
  expect(tabStatus(state({ sessionState: { isCompacting: true } as never }))).toBe("running");
  expect(tabStatus(state({ connectionState: "starting" }))).toBe("running");
  expect(tabStatus(undefined)).toBe("running");
});

test("a held turn is paused, unless it needs you or lost its connection", () => {
  const paused = { isStreaming: true, sessionState: { paused: true } as never };
  expect(tabStatus(state(paused))).toBe("paused");
  expect(tabStatus(state({ ...paused, isStreaming: false }))).toBe("idle");
  expect(tabStatus(state({ ...paused, pendingApprovals: [{}] as never }))).toBe("needs-you");
  expect(tabStatus(state({ ...paused, connectionState: "dead" }))).toBe("error");
});

test("an unusable connection is an error", () => {
  expect(tabStatus(state({ connectionState: "dead" }))).toBe("error");
  expect(tabStatus(state({ connectionError: "bad" }))).toBe("error");
});

test("needs you beats error, and error beats running", () => {
  const ask = { pendingAsk: {} } as Partial<HostSnapshot>;
  expect(tabStatus(state({ ...ask, connectionState: "dead" }))).toBe("needs-you");
  expect(tabStatus(state({ pendingGenericRequests: [{}] as never }))).toBe("needs-you");
  expect(tabStatus(state({ isStreaming: true, connectionState: "dead" }))).toBe("error");
});
